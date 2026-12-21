import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import type { Bindings } from '../auth'
import { buildEdit, editBuild, parseBuild, type TreeSet, treeClass } from '../build'
import { MAX_CONTENT_CHARS } from '../build/codec'
import { loadCatalog } from '../catalog'
import { calculationShape, engineOptions, resources } from '../combat/service'
import { mappingPlan } from '../companion/mapping'
import { type Calculation, CalculationPending, type Calculator, getRelease } from '../engine'
import { addTool } from '../tools'
import { publicProcedure, t } from '../trpc'
import {
	type Allocation,
	analyzeTree,
	classRules,
	fitTree,
	type Graph,
	nodesInRadius,
	type PassiveNode,
	passiveGraph,
	passivePoints,
	treeVersionFinding
} from './graph'
import { parseObservations } from './jewels'
import { activeWeaponSets, checkBuild, checkMods, checkSupports, lookup, strings, supportCandidates } from './validate'

const revision = z.string().max(100).optional().describe('Catalog revision. Defaults to the active snapshot.')
const ref = z.string().trim().min(1).max(200)
const content = z.string().min(1).max(MAX_CONTENT_CHARS).describe('Path of Building XML or share code.')

const supportArgs = {
	skill: ref.describe('Skill gem ID or name.'),
	supports: z.array(ref).default([]).describe('Support gem IDs or names.'),
	revision
}
const buildArgs = { build: content, revision }
const modArgs = {
	base: ref.describe('Base item ID or name.'),
	mods: z.array(ref).describe('Modifier IDs or names.'),
	item_level: z.number().int().min(1).max(100).optional(),
	revision
}
const treeArgs = {
	build: content.optional().describe('Path of Building XML or share code. Optional when nodes are given.'),
	nodes: z.array(ref).max(1000).optional().describe('Allocated passive node IDs.'),
	class_name: z.string().max(100).optional(),
	ascendancy: z
		.string()
		.max(100)
		.optional()
		.describe('Ascendancy name. An alternate, such as Abyssal Lich, is allowed.'),
	tree_version: z.string().max(40).optional(),
	target: ref.optional().describe('Passive node ID to path to.'),
	weapon_sets: z.record(z.string().max(40), z.array(ref).max(500)).optional().describe('Extra nodes per weapon set.'),
	granted: z.array(ref).max(50).optional().describe('Node IDs allocated by items.'),
	choices: z
		.record(ref, ref)
		.optional()
		.describe('Chosen effect ID per variant node ID. Defaults to the choices saved in the build.'),
	revision
}

async function parse(text: string) {
	try {
		return await parseBuild(text)
	} catch (cause) {
		// biome-ignore lint/style/useErrorCause: TRPCError accepts its cause in the first argument.
		throw new TRPCError({
			code: 'BAD_REQUEST',
			message: cause instanceof Error ? cause.message : 'Could not read the build.',
			cause
		})
	}
}

type Args<S extends z.ZodRawShape> = z.output<z.ZodObject<S>>

async function build(env: Bindings, input: Args<typeof buildArgs>) {
	const player = await parse(input.build)
	const { entries, snapshot } = await loadCatalog(env, input.revision)
	const { className, ascendancy, level, treeVersion } = player
	return { build: { className, ascendancy, level, treeVersion }, ...checkBuild(entries, snapshot, player), snapshot }
}

async function mods(env: Bindings, input: Args<typeof modArgs>) {
	const { entries, snapshot } = await loadCatalog(env, input.revision)
	return { ...checkMods(entries, input.base, input.mods, input.item_level), snapshot }
}

async function tree(env: Bindings, input: Args<typeof treeArgs>) {
	const player = input.build ? await parse(input.build) : undefined
	const { entries, snapshot } = await loadCatalog(env, input.revision)
	const mismatch = treeVersionFinding(player?.treeVersion || input.tree_version, snapshot.tree)
	if (mismatch.length)
		return {
			connected: [],
			disconnected: [],
			path: null,
			cost: null,
			nearby: [],
			findings: mismatch,
			skipped: ['Paths require a matching tree revision.'],
			snapshot
		}
	const result = analyzeTree(passiveGraph(entries), {
		nodes: input.nodes ?? player?.nodes ?? [],
		className: input.class_name ?? player?.className ?? '',
		ascendancy: input.ascendancy ?? player?.ascendancy,
		target: input.target,
		weaponSets: input.weapon_sets ?? (player && activeWeaponSets(player)),
		granted: input.granted,
		choices: input.choices ?? player?.treeSets.find(set => set.id === player.active.tree)?.overrides.variants
	})
	return { ...result, snapshot }
}

const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

export const router = t.router({
	gems: publicProcedure.input(z.object({ revision })).query(async ({ ctx, input }) => {
		const { entries, snapshot } = await loadCatalog(ctx.env, input.revision)
		const pick = (kind: 'spell' | 'support') =>
			entries.filter(entry => entry.kind === kind).map(({ id, name, tags }) => ({ id, name, tags }))
		return { skills: pick('spell'), supports: pick('support'), snapshot }
	}),
	supports: publicProcedure.input(z.object(supportArgs)).query(async ({ ctx, input }) => {
		const { entries, snapshot } = await loadCatalog(ctx.env, input.revision)
		return {
			...checkSupports(entries, input.skill, input.supports),
			candidates: supportCandidates(entries, input.skill, input.supports),
			snapshot
		}
	}),
	build: publicProcedure.input(z.object(buildArgs)).mutation(({ ctx, input }) => build(ctx.env, input)),
	mods: publicProcedure.input(z.object(modArgs)).query(({ ctx, input }) => mods(ctx.env, input)),
	graph: publicProcedure.input(z.object({ revision })).query(async ({ ctx, input }) => {
		const { entries, snapshot } = await loadCatalog(ctx.env, input.revision)
		return { nodes: [...passiveGraph(entries).values()], snapshot }
	}),
	tree: publicProcedure.input(z.object(treeArgs)).mutation(({ ctx, input }) => tree(ctx.env, input)),
	jewel: publicProcedure
		.input(z.object({ jewel: ref.optional(), socket: ref.optional(), revision }))
		.query(async ({ ctx, input }) => {
			const { entries, snapshot } = await loadCatalog(ctx.env, input.revision)
			const graph = passiveGraph(entries)
			const jewels = entries
				.filter(
					entry =>
						entry.kind === 'unique' && (entry.name === 'Undying Hate' || entry.fields.radius !== undefined)
				)
				.map(entry => ({
					id: entry.id,
					name: entry.name,
					text: entry.text,
					source: entry.source,
					radius: number(entry.fields.radius),
					tributes: strings(entry.fields.tributes) ?? null,
					seedMin: number(entry.fields.seedMin),
					seedMax: number(entry.fields.seedMax)
				}))
			const jewel = input.jewel
				? jewels.find(item => item.id === input.jewel || item.name.toLowerCase() === input.jewel?.toLowerCase())
				: (jewels.find(item => item.name === 'Undying Hate') ?? jewels[0])
			const sockets = [...graph.values()]
				.filter(node => node.type === 'socket' && !node.ascendancy)
				.map(({ id, name }) => ({ id, name }))
			const socket = input.socket && sockets.some(item => item.id === input.socket) ? input.socket : null
			const unknown: string[] = []
			if (!jewel) unknown.push('No Timeless jewel is in this catalog snapshot.')
			else {
				if (jewel.radius === null) unknown.push(`${jewel.name} has no verified radius in this catalog.`)
				if (!jewel.tributes) unknown.push(`${jewel.name} has no verified tribute list in this catalog.`)
				if (jewel.seedMin === null || jewel.seedMax === null)
					unknown.push(`${jewel.name} has no verified seed range in this catalog.`)
			}
			if (!sockets.length) unknown.push("This catalog's tree has no jewel sockets.")
			const recorded = parseObservations(
				entries
					.filter(
						entry =>
							entry.kind === 'effect' && entry.fields.verified === true && entry.fields.seed !== undefined
					)
					.map(entry => ({ ...entry.fields, outcome: entry.text, source: entry.source })),
				{ game: snapshot.game, tree: snapshot.tree }
			).observations.map(observation => ({
				...observation,
				jewel: lookup(entries, ['unique'], observation.jewel)?.name ?? observation.jewel
			}))
			return {
				jewels,
				jewel: jewel ?? null,
				sockets,
				socket,
				nodes: jewel?.radius != null && socket ? nodesInRadius(graph, socket, jewel.radius) : [],
				observations: jewel
					? recorded.filter(item => item.jewel.toLowerCase() === jewel.name.toLowerCase())
					: [],
				unknown,
				snapshot
			}
		})
})

const checkSet = z.object({ weapon_set: z.number().int().min(1).max(3), skill: calculationShape.skill })
const treeSet = z
	.string()
	.regex(/^\d{1,4}$/)
	.optional()
	.describe('Tree set id from import_pob. Defaults to the active tree.')

/** The tree set to change, the catalog tree it is checked against, and the graph when the versions match. */
async function treeOf(env: Bindings, build: string, set: string | undefined, revision: string | undefined) {
	const player = await parse(build)
	const id = set ?? player.active.tree
	const tree = player.treeSets.find(entry => entry.id === id)
	if (!tree) throw new Error(`There is no tree set ${id}.`)
	const { entries, snapshot } = await loadCatalog(env, revision)
	const mismatch = treeVersionFinding(tree.treeVersion, snapshot.tree)
	return { player, id, tree, snapshot, mismatch, graph: mismatch.length ? null : passiveGraph(entries) }
}
const named = (graph: Graph, label: (node: PassiveNode) => string, ids: string[]) =>
	ids.map(id => {
		const node = graph.get(id)
		return { id, name: node ? label(node) : id }
	})

export function register(mcp: McpServer, env: Bindings, source: z.ZodType<string>, calculate: Calculator) {
	addTool(
		mcp,
		'validate_support_combination',
		'Check whether support gems can support a skill gem. Reports excluded skill types, ineffective supports, same-family conflicts and duplicates, each with catalog evidence. Unknown gems are listed as skipped, never assumed valid.',
		{ ...supportArgs, candidates: z.boolean().default(false) },
		async input => {
			const { entries, snapshot } = await loadCatalog(env, input.revision)
			return {
				...checkSupports(entries, input.skill, input.supports),
				snapshot,
				...(input.candidates && {
					candidates: supportCandidates(entries, input.skill, input.supports).filter(
						s => s.fit === 'compatible'
					)
				})
			}
		}
	)
	addTool(
		mcp,
		'validate_build_constraints',
		'Validate on the selected tree. Provide sets to check multiple skill groups and weapon sets. Uses the connected PoB2 calculator. Reports per-set requirements, costs, recovery, applied supports, gaps and unsupported effects. Saved values are historical and cannot verify edits.',
		{ ...calculationShape, build: source, revision, sets: z.array(checkSet).min(1).optional() },
		async input => {
			const player = await parse(input.build)
			if (input.sets && (input.skill || input.weapon_set))
				throw new Error('Choose either sets or a single skill and weapon_set.')
			const catalog = await loadCatalog(env, input.revision).catch(() => null)
			const entries = catalog?.entries ?? []
			const snapshot = catalog?.snapshot ?? { tree: player.treeVersion }
			const { className, ascendancy, level, treeVersion, active, warnings } = player
			const groups = player.skillSets.find(set => set.id === active.skills)?.groups ?? []
			const cases = input.sets ?? [
				{
					skill: input.skill,
					weapon_set: input.weapon_set ?? player.itemSets.find(set => set.id === active.items)?.weaponSet ?? 1
				}
			]
			const sets = []
			for (const choice of cases) {
				const { weapon_set } = choice
				const enabled = groups.flatMap((g, at) =>
					g.enabled && g.weaponSets.includes(weapon_set) && g.gems.some(gem => gem.enabled && !gem.support)
						? [at + 1]
						: []
				)
				const main = player.mainSkill?.index
				const skill = choice.skill ?? (main && enabled.includes(main) ? main : enabled[0])
				let result: Calculation
				try {
					if (input.revision && env.CATALOG && input.revision !== (await getRelease(env))?.revision)
						throw new Error('Catalog revision mismatch.')
					result = (await calculate([engineOptions(player, { ...input, skill, weapon_set })]))[0]
					if (result.weaponSet !== weapon_set)
						throw new Error(`PoB used weapon set ${result.weaponSet} instead.`)
				} catch (error) {
					if (error instanceof CalculationPending) throw error
					sets.push({
						weapon_set,
						skill,
						source: 'unavailable',
						error: error instanceof Error ? error.message : 'PoB failed.'
					})
					continue
				}
				const validation = checkBuild(entries, snapshot, player, result)
				sets.push({
					weapon_set,
					group: skill,
					skill: result.skill,
					source: 'PoB2 calculator',
					version: result.version,
					...resources(result),
					resists: mappingPlan(result.stats, player, weapon_set).resists,
					spirit: result.stats.SpiritUnreserved ?? null,
					gems: result.gems,
					unsupported: result.unsupported,
					assumptions: result.assumptions,
					...validation
				})
			}
			const checked = sets.filter(s => 'findings' in s)
			const historical = checked.length ? null : checkBuild(entries, snapshot, player)
			return {
				build: { className, ascendancy, level, treeVersion, active, warnings },
				snapshot: catalog?.snapshot ?? null,
				sets,
				calculated_sets: checked.length,
				requested_sets: sets.length,
				catalog_gaps: [...new Set(historical?.catalog_gaps ?? checked.flatMap(s => s.catalog_gaps))],
				source: historical
					? Object.keys(player.stats).length
						? 'saved PoB stats only, possibly stale. Requested sets were not verified.'
						: 'No saved or calculated stats. Structural checks only.'
					: 'PoB2 calculator',
				findings: historical?.findings ?? checked.flatMap(s => s.findings),
				skipped: [
					...new Set([
						...(catalog
							? []
							: ['Catalog unavailable. Support, passive and tree rules could not be verified.']),
						...(historical?.skipped ?? checked.flatMap(s => s.skipped)),
						...sets.flatMap(s => ('error' in s ? [`Weapon set ${s.weapon_set}: ${s.error}`] : []))
					])
				]
			}
		}
	)
	addTool(
		mcp,
		'validate_item_mods',
		'Check modifiers against a base item: ordered spawn weights, shared mod groups, item level and affix limits. Reports skipped checks when catalog data is missing.',
		modArgs,
		input => mods(env, input)
	)
	addTool(
		mcp,
		'analyze_passive_tree',
		'Check class, ascendancy, weapon-set, unlock and choice rules. Return a cheapest shared path to a target and to each nearby notable or keystone, with ordered node IDs, effects and point costs. Paths exclude locked and weapon-set-only passives, stop at terminal nodes and count free nodes as 0 points.',
		{ ...treeArgs, build: source.optional() },
		input => tree(env, input)
	)
	addTool(
		mcp,
		'rank_passive_paths',
		'Rank nearby shared paths on this tree by PoB gain per point. Choose targets by node id from analyze_passive_tree. New attribute and variant choices are left at PoB defaults.',
		{
			...calculationShape,
			build: source,
			revision,
			targets: z.array(ref).optional(),
			goal: z.enum(['CombinedDPS', 'TotalEHP']).default('CombinedDPS')
		},
		async input => {
			const player = await parse(input.build)
			const { nearby, snapshot, findings, skipped } = await tree(env, input)
			const paths = nearby.filter(row => !input.targets || input.targets.includes(row.id))
			if (!paths.length)
				return { paths: [], findings, skipped: [...skipped, 'No matching nearby paths.'], snapshot }
			const options = engineOptions(player, input)
			const [base, ...results] = await calculate([
				options,
				...paths.map(row =>
					engineOptions(
						editBuild(player.xml, [
							buildEdit.parse({
								op: 'nodes',
								id: player.active.tree,
								nodes: [...player.nodes, ...row.path]
							})
						]),
						input
					)
				)
			])
			const baseline = base.stats[input.goal]
			const ranked = paths
				.map((row, at) => {
					const result = results[at]
					const value = result.stats[input.goal]
					const comparable =
						Number.isFinite(value) &&
						Number.isFinite(baseline) &&
						base.skill === result.skill &&
						base.weaponSet === result.weaponSet &&
						!result.unsupported.some(reason => reason.startsWith('Passive tree:'))
					return {
						...row,
						value: value ?? null,
						gain_per_point: comparable && row.cost ? (value - baseline) / row.cost : null,
						unsupported: result.unsupported
					}
				})
				.sort((a, b) => (b.gain_per_point ?? -Infinity) - (a.gain_per_point ?? -Infinity))
			return {
				snapshot,
				findings,
				skipped,
				baseline,
				version: base.version,
				goal: input.goal,
				skill: base.skill,
				weapon_set: base.weaponSet,
				paths: ranked
			}
		}
	)
	addTool(
		mcp,
		'set_tree_class',
		'Change the class and ascendancy of a tree set on a copy. Drops start nodes of the old class and ascendancy and keeps every other allocation. Lists allocations that become invalid. Remove them with a nodes edit or fit_passive_tree.',
		{
			build: source,
			set: treeSet,
			class_name: z.string().trim().min(1).max(40),
			ascendancy: z.string().trim().min(1).max(40).optional().describe('Ascendancy name. Omit for none.'),
			revision
		},
		async input => {
			const { player, id, snapshot, mismatch, graph } = await treeOf(env, input.build, input.set, input.revision)
			const change = { op: 'class', id, className: input.class_name, ascendancy: input.ascendancy ?? null }
			let build = editBuild(player.xml, [buildEdit.parse(change)])
			if (!graph)
				return {
					build,
					set: id,
					removed: [],
					invalid: [],
					findings: mismatch,
					skipped: ['Allocations were not checked without a matching tree revision.'],
					snapshot
				}
			const { legal, label } = classRules(graph, input.class_name, input.ascendancy)
			const nodes = build.treeSets.find(entry => entry.id === id)!.nodes
			const starts = nodes.filter(node => graph.get(node)?.start && !legal(graph.get(node)!))
			if (starts.length)
				build = editBuild(build.xml, [
					buildEdit.parse({ op: 'nodes', id, nodes: nodes.filter(node => !starts.includes(node)) })
				])
			const tree = build.treeSets.find(entry => entry.id === id)!
			const result = analyzeTree(graph, {
				nodes: tree.nodes,
				className: input.class_name,
				ascendancy: input.ascendancy,
				weaponSets: tree.weaponSets,
				choices: tree.overrides.variants
			})
			const connected = new Set(result.connected)
			return {
				build,
				set: id,
				removed: named(graph, label, starts),
				invalid: named(
					graph,
					label,
					tree.nodes.filter(node => graph.has(node) && !connected.has(node))
				),
				findings: result.findings,
				skipped: result.skipped,
				snapshot
			}
		}
	)
	addTool(
		mcp,
		'fit_passive_tree',
		'Remove allocations from a tree set on a copy until it fits a level or a point budget, connected to the class start. Never adds passives. With the MCP calculator, drops the dead-end paths that lose the least PoB goal per point. Without it, prunes the leaf farthest from the start first. Lists removed nodes in the order to take them back while levelling. Ascendancy, start and free passives stay. A level also sets the character level.',
		{
			...calculationShape,
			build: source,
			set: treeSet,
			level: z
				.number()
				.int()
				.min(1)
				.max(100)
				.optional()
				.describe('Character level. Points are one per level after 1 plus act quest points, as in PoB.'),
			points: z.number().int().min(0).max(300).optional().describe('Passive point budget, instead of a level.'),
			keep: z
				.array(z.string().regex(/^\d{1,7}$/))
				.max(500)
				.default([])
				.describe('Allocated node IDs to keep. Their paths stay too.'),
			goal: z.enum(['CombinedDPS', 'TotalEHP']).default('CombinedDPS'),
			revision
		},
		async input => {
			if ((input.level === undefined) === (input.points === undefined)) throw new Error('Give a level or points.')
			const { player, id, tree, snapshot, mismatch, graph } = await treeOf(
				env,
				input.build,
				input.set,
				input.revision
			)
			if (!graph) throw new Error(mismatch[0].message)
			const missing = input.keep.filter(node => !tree.nodes.includes(node))
			if (missing.length)
				throw new Error(`Tree set ${id} does not allocate ${missing.join(', ')}. Fitting never adds passives.`)
			const { className, ascendancy } = classOfTree(player, tree)
			const budget = input.points ?? passivePoints(input.level!)
			const level = input.level === undefined ? [] : [buildEdit.parse({ op: 'level', level: input.level })]
			const fit = {
				nodes: tree.nodes,
				weaponSets: tree.weaponSets,
				className,
				ascendancy,
				keep: input.keep,
				budget
			}
			const reference = editBuild(player.xml, [buildEdit.parse({ op: 'activate', kind: 'tree', id }), ...level])
			async function measure(allocations: Allocation[]) {
				const jobs = allocations.map(({ nodes }) =>
					engineOptions(editBuild(reference.xml, [buildEdit.parse({ op: 'nodes', id, nodes })]), input)
				)
				const results: Calculation[] = []
				// Batches the size of rank_passive_paths keep each calculator message small.
				for (let at = 0; at < jobs.length; at += 13) results.push(...(await calculate(jobs.slice(at, at + 13))))
				const [base] = results
				if (!Number.isFinite(base.stats[input.goal]))
					throw new Error(`PoB calculated no ${input.goal} for this tree.`)
				return results.map(result =>
					Number.isFinite(result.stats[input.goal]) &&
					result.skill === base.skill &&
					result.weaponSet === base.weaponSet &&
					!result.unsupported.some(reason => reason.startsWith('Passive tree:'))
						? result.stats[input.goal]
						: null
				)
			}
			let result: Awaited<ReturnType<typeof fitTree>>
			let reason = ''
			try {
				result = await fitTree(graph, fit, measure)
			} catch (error) {
				if (error instanceof CalculationPending) throw error
				reason = error instanceof Error ? error.message : 'PoB failed.'
				result = await fitTree(graph, fit)
			}
			const dropped = new Set(result.removed.map(node => node.id))
			const { overrides } = tree
			const build = editBuild(player.xml, [
				...level,
				...(['strength', 'dexterity', 'intelligence'] as const).flatMap(attribute =>
					overrides[attribute]
						.filter(node => dropped.has(node))
						.map(node => buildEdit.parse({ op: 'attribute', id, node, attribute: null }))
				),
				...Object.keys(overrides.variants)
					.filter(node => dropped.has(node))
					.map(node => buildEdit.parse({ op: 'variant', id, node, effect: null })),
				...(dropped.size ? [buildEdit.parse({ op: 'nodes', id, nodes: result.nodes })] : [])
			])
			const kept = build.treeSets.find(entry => entry.id === id)!
			const { label } = classRules(graph, className, ascendancy)
			const analysis = analyzeTree(graph, {
				nodes: kept.nodes,
				className,
				ascendancy,
				weaponSets: kept.weaponSets,
				choices: kept.overrides.variants
			})
			// A tree within its points still fails when a kept passive has no path to the class start.
			const loose = analysis.disconnected.length
			const fits = result.fits && !loose
			return {
				build,
				set: id,
				level: input.level ?? null,
				budget,
				points: { before: result.before, after: result.after },
				fits,
				kept: result.kept,
				removed: result.removed,
				attributes: {
					strength: named(graph, label, kept.overrides.strength),
					dexterity: named(graph, label, kept.overrides.dexterity),
					intelligence: named(graph, label, kept.overrides.intelligence)
				},
				method: !result.removed.length
					? fits
						? 'The tree already fits. Nothing was removed.'
						: 'Nothing was removed.'
					: result.ranked
						? `Removed the dead-end paths that lose the least PoB ${input.goal} per point. Each loss was measured when its path first became removable.`
						: `Not ranked by PoB: ${reason} Pruned the leaf farthest from the class start first, then the highest node ID.`,
				...(!result.fits && {
					next: `The rest costs ${result.after} points. Kept nodes, their paths and nodes outside this catalog stay. Keep fewer nodes or raise the budget.`
				}),
				...(result.fits &&
					loose > 0 && {
						next: `${loose} allocated passives have no path to the class start. See findings. Fitting never adds passives.`
					}),
				findings: analysis.findings,
				skipped: [
					...analysis.skipped,
					'Ascendancy, class start and free passives stay and use no passive points.'
				],
				snapshot
			}
		}
	)
}

/** A tree set's own class, or the build's class for the active set when the set names none. */
function classOfTree(player: { className: string; ascendancy: string; active: { tree: string } }, tree: TreeSet) {
	const names = treeClass(tree)
	const active = tree.id === player.active.tree
	return {
		className: names.className || player.className,
		ascendancy: names.ascendancy || (active ? player.ascendancy : '') || undefined
	}
}
