import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import type { Bindings } from '../auth'
import { parseBuild } from '../build'
import { MAX_CONTENT_CHARS } from '../build/codec'
import { loadCatalog } from '../catalog'
import { addTool } from '../tools'
import { publicProcedure, t } from '../trpc'
import { analyzeTree, nodesInRadius, passiveGraph, treeVersionFinding } from './graph'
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

async function supports(env: Bindings, input: Args<typeof supportArgs>) {
	const { entries, snapshot } = await loadCatalog(env, input.revision)
	return { ...checkSupports(entries, input.skill, input.supports), snapshot }
}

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

export function register(mcp: McpServer, env: Bindings) {
	addTool(
		mcp,
		'validate_support_combination',
		'Check whether support gems can support a skill gem. Reports excluded skill types, ineffective supports, same-family conflicts and duplicates, each with catalog evidence. Unknown gems are listed as skipped, never assumed valid.',
		supportArgs,
		input => supports(env, input)
	)
	addTool(
		mcp,
		'validate_build_constraints',
		'Check a Path of Building build for support conflicts, attribute requirements, uncapped resistances, over-reserved Spirit, disconnected passives and tree version mismatches. Uses saved stats and lists checks skipped for missing data.',
		buildArgs,
		input => build(env, input)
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
		'Check passive allocations for connection to the class start, ascendancy, weapon-set, unlock and multiple-choice rules, then find the cheapest legal path to a target and nearby unallocated notables. Paths never pass through keystones, masteries, choice options or nodes the catalog marks as terminal, never use locked nodes, and count free nodes as 0 points.',
		treeArgs,
		input => tree(env, input)
	)
}
