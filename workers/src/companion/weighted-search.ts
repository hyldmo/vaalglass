// A Path of Exile 2 trade search for one equipment slot from PoB2's own modifier weights. It returns a link and never
// contacts GGG. The MCP tool and the browser share it, so it takes any Calculator and imports no MCP or server code.
import { z } from 'zod'
import { editBuild, parseBuild } from '../build/model'
import { SLOTS, WEAPON_SETS } from '../build/slots'
import { calculationShape, engineOptions, resources } from '../combat/service'
import type { Calculator, Job } from '../engine'
import { mappingPlan } from './mapping'
import { currencies } from './market'
import { statuses, tradeUrl } from './price'

const minimum = z.number().nonnegative().optional()
const maximum = z.number().int().nonnegative().optional()
const bounds = { min: z.number().optional(), max: z.number().optional() }
const stat = z.strictObject({
	stat: z
		.string()
		.trim()
		.min(1)
		.max(200)
		.describe('Trade stat id, such as explicit.stat_3299347043, or its text, such as "+# to maximum Life".'),
	type: z
		.enum([
			'pseudo',
			'explicit',
			'implicit',
			'fractured',
			'crafted',
			'enchant',
			'rune',
			'desecrated',
			'sanctum',
			'skill'
		])
		.optional()
		.describe('Modifier type of a stat given as text. Defaults to explicit. rune is the Augment type.'),
	...bounds
})
// Keys of the trade site's equipment filters.
const equipmentFilters = {
	physical_dps: 'pdps',
	elemental_dps: 'edps',
	total_dps: 'dps',
	attacks_per_second: 'aps',
	critical_chance: 'crit',
	armour: 'ar',
	evasion: 'ev',
	energy_shield: 'es',
	block: 'block',
	spirit: 'spirit'
} as const
type EquipmentFilter = keyof typeof equipmentFilters
const attributes = [
	['strength', 'Str', 'str', 'Strength'],
	['dexterity', 'Dex', 'dex', 'Dexterity'],
	['intelligence', 'Int', 'int', 'Intelligence']
] as const

export const weightedShape = {
	...calculationShape,
	league: z.string().trim().min(1).max(80),
	currency: z.enum(currencies).default('exalted'),
	budget: z.number().positive(),
	slot: z.enum(SLOTS),
	base: z.string().trim().min(1).max(100).optional().describe('Only this base type, such as Ruby Ring.'),
	category: z
		.string()
		.regex(/^[\w.]+$/)
		.max(40)
		.optional()
		.describe('Trade category, such as weapon.twosword. The default is the category PoB picks from the slot.'),
	weights: z
		.partialRecord(z.enum(['CombinedDPS', 'FullDPS', 'TotalEHP', 'Life', 'EnergyShield']), z.number().positive())
		.default({ CombinedDPS: 1, TotalEHP: 0.5 }),
	status: z
		.enum(statuses)
		.default('available')
		.describe(
			'Listing status. securable: instant buyout. available: instant buyout and in person. online: in person with the seller online. any: also offline sellers.'
		),
	exclude_corrupted: z
		.boolean()
		.default(false)
		.describe('Leave out corrupted and mirrored items. PoB then skips the modifiers that only corruption adds.'),
	minimum_bonuses: z
		.strictObject({
			strength: minimum,
			dexterity: minimum,
			intelligence: minimum,
			all_attributes: minimum,
			fire_resistance: minimum,
			cold_resistance: minimum,
			lightning_resistance: minimum,
			chaos_resistance: minimum,
			life: minimum
		})
		.optional()
		.describe(
			'Pseudo totals the new item must add. Each overrides the protected value for its stat. 0 removes it.'
		),
	maximum_requirements: z
		.strictObject({ str: maximum, dex: maximum, int: maximum, lvl: maximum })
		.optional()
		.describe('Raw item requirements before multipliers. Each overrides the protected value.'),
	stats: z.array(stat).max(20).default([]).describe('Every listed stat must be on the item, within its bounds.'),
	any_of: z
		.array(z.strictObject({ count: z.number().int().min(1).default(1), stats: z.array(stat).min(1).max(20) }))
		.max(5)
		.default([])
		.describe('Groups where at least count stats must match, such as life leech as an implicit or an explicit.'),
	equipment: z
		.partialRecord(
			z.enum(Object.keys(equipmentFilters) as [EquipmentFilter, ...EquipmentFilter[]]),
			z.strictObject(bounds)
		)
		.default({})
		.describe('Bounds on item properties, such as {"physical_dps": {"min": 300}}.'),
	protect: z
		.boolean()
		.default(true)
		.describe(
			'Calculate the build with this slot empty on each weapon set that uses it. Derive the minimum bonuses and maximum requirements that keep every attribute requirement met and capped resistances capped.'
		)
}
export type WeightedSearch = z.output<z.ZodObject<typeof weightedShape>>

type Bounds = { min?: number; max?: number }
type Derived = { value: number; weapon_set: number; reason: string }
const filter = (id: string, { min, max }: Bounds) =>
	min === undefined && max === undefined ? { id } : { id, value: { min, max } }
function keep(rows: Record<string, Derived>, key: string, row: Derived, wins: (next: number, now: number) => boolean) {
	if (!rows[key] || wins(row.value, rows[key].value)) rows[key] = row
}
/**
 * The smallest raw bonus that lifts an attribute from `have` to `target`. PoB rounds the raw sum times the multiplier,
 * so 15% increased Intelligence needs a +6 item for 7 more. The lowest raw sum that rounds to `have` asks the most
 * of the item, so the result is never too low.
 */
function rawBonus(have: number, target: number, multiplier = 1) {
	if (!(multiplier > 0) || multiplier === 1) return Math.ceil(target - have)
	let base = Math.floor(have / multiplier) - 1
	while (Math.round(base * multiplier) < have) base++
	let bonus = Math.max(0, Math.ceil(target / multiplier) - base - 1)
	while (Math.round((base + bonus) * multiplier) < target) bonus++
	return bonus
}
/** The largest raw requirement whose multiplied value PoB rounds down to at most the attribute. */
function highest(attribute: number, multiplier: number) {
	let raw = Math.floor((attribute + 1) / multiplier)
	while (raw > 0 && Math.floor(raw * multiplier) > attribute) raw--
	return raw
}

export async function weightedSearch(input: WeightedSearch, calculate: Calculator) {
	const player = await parseBuild(input.build)
	const statWeights = Object.entries(input.weights).map(([stat, weightMult]) => ({ stat, weightMult }))
	if (!statWeights.length) throw new Error('Select at least one PoB goal.')
	for (const group of input.any_of)
		if (group.count > group.stats.length)
			throw new Error(`An any_of group with count ${group.count} needs as many stats.`)
	const named = [...input.stats, ...input.any_of.flatMap(group => group.stats)]
	// A weapon slot belongs to one weapon set, and its item's bonuses apply only there.
	const own = WEAPON_SETS.findIndex(set => (set as readonly string[]).includes(input.slot)) + 1
	if (own && input.weapon_set && input.weapon_set !== own) throw new Error(`${input.slot} is in weapon set ${own}.`)
	const active = player.itemSets.find(set => set.id === player.active.items)?.weaponSet ?? 1
	const tradeSet = own || input.weapon_set || active
	const groups = player.skillSets.find(set => set.id === player.active.skills)?.groups ?? []
	// As in validate_build_constraints: the main skill if it runs on the set, else the first enabled skill there.
	const skillOn = (set: number, without?: string) => {
		const enabled = groups.flatMap((group, at) =>
			group.enabled &&
			group.slot !== without &&
			group.weaponSets.includes(set) &&
			group.gems.some(gem => gem.enabled && !gem.support)
				? [at + 1]
				: []
		)
		const main = player.mainSkill?.index
		return main && enabled.includes(main) ? main : enabled[0]
	}
	const tradeSkill = input.skill ?? skillOn(tradeSet)
	const jobs: Job[] = [
		{
			...engineOptions(player, { ...input, skill: tradeSkill, weapon_set: tradeSet }),
			trade: {
				slot: input.slot,
				statWeights,
				includeCorrupted: !input.exclude_corrupted,
				stats: named.map(entry => ({ name: entry.stat, type: entry.type }))
			}
		}
	]

	// A third weapon set needs a passive or a saved choice, so only check it when the build shows one.
	const third = tradeSet === 3 || player.items.some(item => (WEAPON_SETS[2] as readonly string[]).includes(item.slot))
	const candidates = !input.protect ? [] : own ? [own] : third ? [1, 2, 3] : [1, 2]
	const empty = candidates.length
		? editBuild(player.xml, [{ op: 'item', set: player.active.items, slot: input.slot, text: null }])
		: player
	const notes = own && input.protect ? [`${input.slot} is in weapon set ${own}, so only that set was checked.`] : []
	const checks = candidates.flatMap(set => {
		// Skills that the slot's own item grants leave with it.
		const skill = skillOn(set, input.slot)
		if (!skill) {
			notes.push(`Weapon set ${set} has no enabled skill without ${input.slot}, so it was not checked.`)
			return []
		}
		const full =
			set === tradeSet && skill === tradeSkill
				? 0
				: jobs.push(engineOptions(player, { ...input, skill, weapon_set: set })) - 1
		// The stat sources carry each attribute multiplier. A calculator built before them returns none.
		const without =
			jobs.push({
				...engineOptions(empty, { ...input, skill, weapon_set: set }),
				sources: { sets: [{ weaponSet: set, skill }] }
			}) - 1
		return [{ set, full, without }]
	})

	const results = await calculate(jobs)
	const [result] = results
	if (!result.trade) throw new Error('This calculator release does not return trade weights. No search generated.')
	const { category, minimum, weights, stats: resolved = [] } = result.trade
	if ((named.length || input.exclude_corrupted) && result.trade.stats?.length !== named.length)
		throw new Error(
			'This calculator release predates named trade stats and the corrupted item exclusion, so it would ignore them. No search generated. Remove stats, any_of and exclude_corrupted, or use a newer calculator release.'
		)

	const bonusRows: Record<string, Derived> = {}
	const requirementRows: Record<string, Derived> = {}
	for (const { set, full, without } of checks) {
		const [before, after] = [results[full], results[without]]
		const moved = [before, after].find(entry => entry.weaponSet !== set)
		if (moved)
			throw new Error(
				`PoB calculated weapon set ${moved.weaponSet} instead of ${set}. No search generated. Choose another skill or turn protect off.`
			)
		const { stats } = after
		for (const [bonus, key, , name] of attributes) {
			const have = stats[key]
			const current = before.stats[key]
			const required = stats[`Req${key}`] ?? 0
			const lacking = (before.stats[`Req${key}`] ?? 0) - current
			// A met requirement stays met. A requirement the current item already misses must not get worse.
			const target = Number.isFinite(current) ? Math.min(required, current) : required
			if (lacking > 0)
				notes.push(
					`Weapon set ${set} already lacks ${lacking} ${name} with the current item. The search does not ask the new item to close that gap.`
				)
			const multiplier = after.sources?.sets[0]?.attributes?.find(entry => entry.attribute === key)?.multiplier
			if (Number.isFinite(have) && target > have)
				keep(
					bonusRows,
					bonus,
					{
						value: rawBonus(have, target, multiplier),
						weapon_set: set,
						reason: `With ${input.slot} empty, weapon set ${set} has ${have} ${name}. It needs ${target} to keep ${target === required ? `the requirement of ${required}` : `the ${current} it has now`}.${multiplier && multiplier !== 1 ? ` PoB multiplies ${name} on the item by ${multiplier}.` : ''}`
					},
					(next, now) => next > now
				)
		}
		const capped = mappingPlan(before.stats, player, set)
			.resists.filter(row => row.gap <= 0)
			.map(row => row.type)
		for (const row of mappingPlan(stats, player, set).resists)
			if (capped.includes(row.type) && row.gap > 0)
				keep(
					bonusRows,
					`${row.type.toLowerCase()}_resistance`,
					{
						value: Math.ceil(row.gap),
						weapon_set: set,
						reason: `With ${input.slot} empty, weapon set ${set} has ${row.value}% ${row.type} Resistance for a cap of ${row.cap}%.`
					},
					(next, now) => next > now
				)
	}
	const bonuses: Record<string, number | undefined> = {
		...Object.fromEntries(Object.entries(bonusRows).map(([key, row]) => [key, row.value])),
		...input.minimum_bonuses
	}
	// PoB counts an item's own attributes toward its requirement. Only the bonus this search demands is certain.
	const weapon = (input.category ?? category).startsWith('weapon')
	for (const { set, without } of checks) {
		const { stats } = results[without]
		const multiplier = stats[weapon ? 'GlobalWeaponAttributeRequirements' : 'GlobalItemAttributeRequirements'] ?? 1
		for (const [bonus, key, requirement, name] of attributes) {
			const have = stats[key]
			if (!(Number.isFinite(have) && multiplier > 0)) continue
			const attribute = have + (bonuses[bonus] ?? 0)
			const raw = highest(attribute, multiplier)
			keep(
				requirementRows,
				requirement,
				{
					value: raw,
					weapon_set: set,
					reason: `With ${input.slot} empty and the minimum bonus, weapon set ${set} has ${attribute} ${name}. PoB multiplies ${weapon ? 'weapon' : 'item'} requirements by ${multiplier}, so a raw ${raw} needs ${Math.floor(raw * multiplier)}.`
				},
				(next, now) => next < now
			)
		}
	}
	const req = Object.fromEntries(
		Object.entries({
			lvl: player.level,
			...Object.fromEntries(Object.entries(requirementRows).map(([key, row]) => [key, row.value])),
			...input.maximum_requirements
		}).flatMap(([key, max]) => (max === undefined ? [] : [[key, { max }]]))
	)
	const derived = [
		...Object.entries(bonusRows).map(([key, row]) => ({
			constraint: `minimum_bonuses.${key}`,
			...row,
			overridden: input.minimum_bonuses?.[key as keyof typeof input.minimum_bonuses] !== undefined
		})),
		...Object.entries(requirementRows).map(([key, row]) => ({
			constraint: `maximum_requirements.${key}`,
			...row,
			overridden: input.maximum_requirements?.[key as keyof typeof input.maximum_requirements] !== undefined
		}))
	]

	const and = [
		...Object.entries(bonuses).flatMap(([key, min]) =>
			min ? [{ id: `pseudo.pseudo_total_${key}`, value: { min } }] : []
		),
		...input.stats.map((entry, at) => filter(resolved[at].id, entry))
	]
	let next = input.stats.length
	const counts = input.any_of.map(group => ({
		type: 'count',
		value: { min: group.count },
		filters: group.stats.map(entry => filter(resolved[next++].id, entry))
	}))
	const equipment = Object.fromEntries(
		Object.entries(input.equipment).flatMap(([key, value]) =>
			value && (value.min !== undefined || value.max !== undefined)
				? [[equipmentFilters[key as EquipmentFilter], value]]
				: []
		)
	)
	const misc = input.exclude_corrupted ? { corrupted: { option: 'false' }, mirrored: { option: 'false' } } : {}
	// Trade queries allow a complexity of 200. PoB2 counts 54 for the weight group, 4 for category and rarity, 4 per
	// stat group and stat, and 3 per other filter. Reserve the hard constraints before adding the highest weights.
	const used =
		54 +
		4 +
		4 * (1 + counts.length + and.length + counts.reduce((sum, group) => sum + group.filters.length, 0)) +
		3 *
			(1 +
				Object.keys(req).length +
				Object.keys(equipment).length +
				Object.keys(misc).length +
				(input.base ? 1 : 0))
	const room = Math.floor((200 - used) / 4)
	if (room < 1)
		throw new Error(
			'The hard constraints use the whole trade query complexity, so no PoB weights fit. No search generated. Remove some stats or filters.'
		)
	const filters = weights.slice(0, room).map(({ id, weight }) => ({ id, value: { weight } }))
	const query = {
		status: { option: input.status },
		...(input.base && { type: input.base }),
		stats: [
			{ type: 'weight', value: { min: minimum }, filters },
			...(and.length ? [{ type: 'and', filters: and }] : []),
			...counts
		],
		filters: {
			type_filters: {
				filters: { category: { option: input.category ?? category }, rarity: { option: 'nonunique' } }
			},
			req_filters: { filters: req },
			trade_filters: { filters: { price: { option: input.currency, max: input.budget } } },
			...(Object.keys(equipment).length > 0 && { equipment_filters: { filters: equipment } }),
			...(input.exclude_corrupted && { misc_filters: { filters: misc } })
		}
	}
	const body = { query, sort: { 'statgroup.0': 'desc' } }
	return {
		url: tradeUrl(input.league, body),
		...body,
		slot: input.slot,
		weights: input.weights,
		resolved_stats: named.map((entry, at) => ({ stat: entry.stat, ...resolved[at] })),
		protect: input.protect ? { weapon_sets: checks.map(check => check.set), derived, notes } : null,
		modifiers: weights.slice(0, room),
		missing_goals: statWeights.filter(({ stat }) => !Number.isFinite(result.stats[stat])).map(({ stat }) => stat),
		omitted_weights: weights.length - filters.length,
		active: player.active,
		skill: result.skill,
		weapon_set: result.weaponSet,
		version: result.version,
		baseline: resources(result),
		unsupported: [...new Set(results.flatMap(entry => entry.unsupported))],
		assumptions: result.assumptions,
		limits: 'PoB modifier weights approximate a single replacement. Check missing goals. PoB can substitute hit, DoT and combined DPS for unavailable FullDPS. Pseudo totals can include socketed augments. Protect keeps resistances at the cap PoB reports with the slot empty, so lost maximum resistance is not restored, and it counts only the minimum attribute bonus toward the item’s own requirement. It ignores rules that meet requirements with another attribute. Recalculate any actual substitution before buying.'
	}
}
