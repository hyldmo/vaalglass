import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import { MAX_CONTENT_CHARS } from '../build/codec'
import { type NormalizedBuild, parseBuild } from '../build/model'
import { type Calculation, CalculationPending, type Calculator, remoteCalculator } from '../engine'

// PoB output names from the pinned release (Modules/CalcOffence.lua, CalcDefence.lua and Calcs.lua).
export const dpsStats = {
	selected_hit: 'TotalDPS',
	selected_dot: 'TotalDotDPS',
	ignite: 'IgniteDPS',
	poison: 'PoisonDPS',
	bleed: 'BleedDPS',
	selected_combined: 'CombinedDPS',
	full: 'FullDPS'
} as const
export const defenceStats = [
	'Life',
	'LifeUnreserved',
	'EnergyShield',
	'Mana',
	'ManaUnreserved',
	'Spirit',
	'SpiritUnreserved',
	'Armour',
	'Evasion',
	'FireResist',
	'ColdResist',
	'LightningResist',
	'ChaosResist',
	'BlockChance',
	'SpellBlockChance',
	'TotalEHP',
	'PhysicalMaximumHitTaken',
	'FireMaximumHitTaken',
	'ColdMaximumHitTaken',
	'LightningMaximumHitTaken',
	'ChaosMaximumHitTaken',
	'NetManaRegen',
	'LifeLeechGainRate',
	'PowerChargesMax',
	'FrenzyChargesMax',
	'EnduranceChargesMax'
]
const attributeKeys = ['Str', 'Dex', 'Int']
const keyStats = [
	...new Set([
		...Object.values(dpsStats),
		...defenceStats,
		...attributeKeys.flatMap(key => [key, `Req${key}`]),
		...['Life', 'Mana', 'EnergyShield'].flatMap(key =>
			['RegenRecovery', 'LeechGainRate', 'OnHit'].map(field => key + field)
		),
		...['Life', 'Mana', 'ES'].flatMap(key => ['Cost', 'PerSecondCost'].map(field => key + field)),
		'Speed'
	])
]

export function resources({ stats }: Pick<Calculation, 'stats'>) {
	const attributes = attributeKeys.map(key => {
		const have = stats[key] ?? null
		const required = stats[`Req${key}`] ?? null
		return { key, have, required, margin: have === null || required === null ? null : have - required }
	})
	const recovery = ['Life', 'Mana', 'EnergyShield'].map(pool => {
		// PoB names energy shield costs ES.
		const paid = pool === 'EnergyShield' ? 'ES' : pool
		const cost = stats[`${paid}Cost`] ?? null
		const per_second = stats[`${paid}PerSecondCost`] ?? null
		const regen = stats[`Net${pool}Regen`] ?? stats[`${pool}RegenRecovery`] ?? null
		const leech = stats[`${pool}LeechGainRate`] ?? null
		return {
			pool,
			cost,
			per_second,
			percent_cost: stats[`${paid}PercentCost`] ?? null,
			percent_per_second: stats[`${paid}PercentPerSecondCost`] ?? null,
			regen,
			leech,
			on_hit: stats[`${pool}OnHit`] ?? null,
			on_hit_rate: stats[`${pool}OnHitRate`] ?? null,
			on_kill: stats[`${pool}OnKill`] ?? null,
			regen_minus_cost: regen === null || per_second === null ? null : regen - per_second
		}
	})
	const equipment_requirements = Object.fromEntries(
		Object.entries(stats).filter(([key]) => key.includes('RequirementsOn') || key.endsWith('AttributeRequirements'))
	)
	return {
		attributes,
		equipment_requirements,
		recovery,
		uses_per_second: stats.Speed ?? null,
		limits: 'Null means unknown. Leech and on-hit recovery depend on contact. Single-skill rates do not prove rotation sustain.'
	}
}

const content = z.string().min(1).max(MAX_CONTENT_CHARS).describe('Path of Building XML or share code.')
const configuration = z
	.record(z.string().max(100), z.union([z.string().max(200), z.number(), z.boolean()]))
	.refine(value => Object.keys(value).length <= 200, 'Use at most 200 configuration entries.')
	.describe('PoB configuration inputs by name, as stored in the build’s Config section.')

export const calculationShape = {
	build: content,
	skill: z
		.number()
		.int()
		.min(1)
		.optional()
		.describe('Skill group number, starting at 1. Defaults to the main skill.'),
	weapon_set: z.number().int().min(1).max(3).optional().describe('Weapon set 1, 2 or 3. Defaults to the active set.'),
	configuration: configuration.optional(),
	clean: z.boolean().default(false).describe('Calculate with clean upstream PoB, without Vaalglass fixes.')
}
export const reconcileShape = {
	...calculationShape,
	observed: z
		.record(z.string().max(100), z.number())
		.refine(value => Object.keys(value).length > 0, 'Enter at least one observed value.')
		.describe('Values seen in game, keyed by PoB stat name, for example {"Life": 4210, "FireResist": 75}.'),
	tolerances: z
		.record(z.string().max(100), z.number().min(0))
		.optional()
		.describe('Allowed absolute difference per stat. Defaults to 0.5, the rounding of a displayed whole number.')
}
export const compareShape = {
	...calculationShape,
	build: content.describe('Baseline Path of Building XML or share code.'),
	candidate: content.optional().describe('Changed build. Defaults to the baseline, to compare configuration only.'),
	candidate_skill: calculationShape.skill,
	candidate_weapon_set: calculationShape.weapon_set,
	candidate_configuration: configuration
		.optional()
		.describe('Configuration for the candidate. Defaults to configuration.')
}

type Options = z.output<z.ZodObject<typeof calculationShape>>
type Stats = Record<string, number>

async function load(content: string) {
	try {
		return await parseBuild(content)
	} catch (cause) {
		if (cause instanceof TRPCError) throw cause
		// biome-ignore lint/style/useErrorCause: TRPCError accepts its cause in the first argument.
		throw new TRPCError({
			code: 'BAD_REQUEST',
			message: cause instanceof Error ? cause.message : 'Could not read the build.',
			cause
		})
	}
}

export const engineOptions = (build: NormalizedBuild, input: Options) => {
	const tree = build.treeSets.find(t => t.id === build.active.tree)
	return {
		expectedTree: tree && {
			id: tree.id,
			nodes: tree.nodes,
			weaponSets: tree.weaponSets,
			overrides: tree.overrides
		},
		xml: build.xml,
		treeVersion: build.treeVersion,
		skill: input.skill ?? build.mainSkill?.index,
		weaponSet: input.weapon_set ?? build.itemSets.find(set => set.id === build.active.items)?.weaponSet ?? 1,
		configuration: { ...build.config, ...input.configuration },
		clean: input.clean
	}
}
const pick = (stats: Stats, keys: readonly string[]) => Object.fromEntries(keys.map(key => [key, stats[key] ?? null]))
const dps = (stats: Stats) =>
	Object.fromEntries(Object.entries(dpsStats).map(([group, key]) => [group, stats[key] ?? null]))
function failure(error: unknown) {
	if (error instanceof CalculationPending) throw error
	return error instanceof Error ? error.message : 'The calculation engine failed.'
}

export async function calculateBuild(input: Options, calculate: Calculator = remoteCalculator) {
	const build = await load(input.build)
	const [result] = await calculate([engineOptions(build, input)])
	return {
		source: 'calculated' as const,
		skill: result.skill,
		weapon_set: result.weaponSet,
		active: build.active,
		...resources(result),
		options: result.options,
		gems: result.gems,
		dps: dps(result.stats),
		defence: pick(result.stats, defenceStats),
		saved: { dps: dps(build.stats), defence: pick(build.stats, defenceStats) },
		stats: result.stats,
		version: result.version,
		assumptions: result.assumptions,
		unsupported: result.unsupported
	}
}

export async function reconcileDefences(
	input: z.output<z.ZodObject<typeof reconcileShape>>,
	calculate: Calculator = remoteCalculator
) {
	if (!Object.keys(input.observed).length) throw new Error('Enter at least one observed value.')
	if (Object.values(input.tolerances ?? {}).some(value => value < 0))
		throw new Error('Tolerances must be zero or greater.')
	const build = await load(input.build)
	const calculated = await calculate([engineOptions(build, input)])
		.then(([result]) => result)
		.catch((error: unknown) => failure(error))
	const expected = typeof calculated === 'string' ? build.stats : calculated.stats
	const rows = Object.entries(input.observed).map(([stat, observed]) => {
		const tolerance = input.tolerances?.[stat] ?? 0.5
		const value = expected[stat] ?? null
		const difference = value === null ? null : value - observed
		return {
			stat,
			observed,
			expected: value,
			saved: build.stats[stat] ?? null,
			difference,
			tolerance,
			status:
				difference === null
					? ('unknown' as const)
					: Math.abs(difference) <= tolerance
						? ('match' as const)
						: ('mismatch' as const)
		}
	})
	return {
		basis: typeof calculated === 'string' ? ('saved' as const) : ('calculated' as const),
		engine_error: typeof calculated === 'string' ? calculated : null,
		version: typeof calculated === 'string' ? null : calculated.version,
		matches: rows.filter(row => row.status === 'match').length,
		mismatches: rows.filter(row => row.status === 'mismatch').length,
		unknown: rows.filter(row => row.status === 'unknown').length,
		rows
	}
}

function diff(baseline: Stats, candidate: Stats) {
	return keyStats
		.filter(stat => stat in baseline || stat in candidate)
		.map(stat => {
			const before = baseline[stat] ?? null
			const after = candidate[stat] ?? null
			const difference = before === null || after === null ? null : after - before
			return {
				stat,
				baseline: before,
				candidate: after,
				difference,
				percent:
					difference === null || before === 0 || before === null
						? null
						: (difference / Math.abs(before)) * 100
			}
		})
}

function changes(
	baseline: NormalizedBuild,
	candidate: NormalizedBuild,
	input: z.output<z.ZodObject<typeof compareShape>>
) {
	const beforeConfig = { ...baseline.config, ...input.configuration }
	const afterConfig = { ...candidate.config, ...(input.candidate_configuration ?? input.configuration) }
	const nodes = new Set(baseline.nodes)
	const nextNodes = new Set(candidate.nodes)
	const items = (build: NormalizedBuild) => new Map(build.items.map(item => [item.slot, item]))
	const [before, after] = [items(baseline), items(candidate)]
	const tree = (build: NormalizedBuild) => build.treeSets.find(set => set.id === build.active.tree)
	const describe = (build: NormalizedBuild) => {
		const spec = tree(build)
		return {
			active: build.active,
			title: spec?.title,
			nodes: build.nodes.length,
			weapon_sets: spec?.weaponSets,
			overrides: spec?.overrides,
			masteries: spec?.masteries,
			jewels: spec?.jewels.map(({ nodeId, name }) => ({ nodeId, name })),
			warnings: build.warnings
		}
	}
	const groups = (build: NormalizedBuild) =>
		build.skillSets
			.find(set => set.id === build.active.skills)
			?.groups.map(group => {
				const gems = group.gems.map(
					gem => `${gem.name} ${gem.level}/${gem.quality}%${gem.enabled ? '' : ' (disabled)'}`
				)
				return `${gems.join(' + ')} · sets ${group.weaponSets.join(', ')}${group.enabled ? '' : ' (disabled)'}${group.includeInFullDPS ? ' (Full DPS)' : ''}`
			}) ?? []
	const [left, right] = [groups(baseline), groups(candidate)]
	return {
		configuration: [...new Set([...Object.keys(beforeConfig), ...Object.keys(afterConfig)])]
			.filter(key => beforeConfig[key] !== afterConfig[key])
			.map(key => ({ key, baseline: beforeConfig[key] ?? null, candidate: afterConfig[key] ?? null })),
		character: (['className', 'ascendancy', 'level', 'treeVersion'] as const)
			.filter(field => baseline[field] !== candidate[field])
			.map(field => ({ field, baseline: baseline[field], candidate: candidate[field] })),
		nodes_added: candidate.nodes.filter(node => !nodes.has(node)),
		nodes_removed: baseline.nodes.filter(node => !nextNodes.has(node)),
		trees: {
			baseline: describe(baseline),
			candidate: describe(candidate),
			shared: baseline.nodes.filter(node => nextNodes.has(node))
		},
		notes_changed: baseline.notes !== candidate.notes,
		items: [...new Set([...before.keys(), ...after.keys()])]
			.filter(slot => before.get(slot)?.text !== after.get(slot)?.text)
			.map(slot => ({
				slot,
				baseline: before.get(slot)?.name ?? null,
				candidate: after.get(slot)?.name ?? null
			})),
		skills: Array.from({ length: Math.max(left.length, right.length) }, (_, index) => ({
			group: index + 1,
			baseline: left[index] ?? null,
			candidate: right[index] ?? null
		})).filter(entry => entry.baseline !== entry.candidate)
	}
}

export async function compareBuilds(
	input: z.output<z.ZodObject<typeof compareShape>>,
	calculate: Calculator = remoteCalculator
) {
	const [baseline, candidate] = await Promise.all([load(input.build), load(input.candidate ?? input.build)])
	// One release for both sides, so a promotion mid-comparison cannot mix engines.
	const calculated = await calculate([
		engineOptions(baseline, input),
		engineOptions(candidate, {
			...input,
			skill: input.candidate_skill ?? input.skill,
			weapon_set: input.candidate_weapon_set ?? input.weapon_set,
			configuration: input.candidate_configuration ?? input.configuration
		})
	]).catch((error: unknown) => failure(error))
	return {
		changes: changes(baseline, candidate, input),
		saved: diff(baseline.stats, candidate.stats),
		calculated:
			typeof calculated === 'string'
				? null
				: {
						skill: { baseline: calculated[0].skill, candidate: calculated[1].skill },
						weapon_set: { baseline: calculated[0].weaponSet, candidate: calculated[1].weaponSet },
						rows: diff(calculated[0].stats, calculated[1].stats),
						resources: { baseline: resources(calculated[0]), candidate: resources(calculated[1]) },
						version: calculated[0].version,
						assumptions: [...new Set([...calculated[0].assumptions, ...calculated[1].assumptions])],
						unsupported: [...new Set([...calculated[0].unsupported, ...calculated[1].unsupported])]
					},
		engine_error: typeof calculated === 'string' ? calculated : null
	}
}
