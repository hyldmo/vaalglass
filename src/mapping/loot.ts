import type { BuildEdit, Item, NormalizedBuild } from '../../workers/src/build'
import { buildEdit, editBuild } from '../../workers/src/build/model'
import { WEAPON_SETS } from '../../workers/src/build/slots'
import { engineOptions, resources } from '../../workers/src/combat/service'
import { allocated, elements, mappingPlan } from '../../workers/src/companion/mapping'
import type { Calculator, Job } from '../../workers/src/engine'

type Hands = 'one' | 'two' | 'off'
type Attribute = 'Str' | 'Dex' | 'Int'
type Stats = Record<string, number>

/** An item as Ctrl+C copies it in game or on the trade site. */
export type Drop = {
	text: string
	itemClass: string
	rarity: string
	name: string
	base: string
	/** How many hands a weapon takes, or the slots of other gear. */
	gear: Hands | string[]
	level: number
	attributes: Partial<Record<Attribute, number>>
}

const setIndex = (slot: string) => WEAPON_SETS.findIndex(([main, off]) => main === slot || off === slot)
const ROMAN = ['I', 'II', 'III']
const GEAR: [RegExp, Hands | string[]][] = [
	[/^(Claws|Daggers|Wands|One Hand (Swords|Axes|Maces)|Sceptres|Spears|Flails)$/, 'one'],
	[/^(Bows|Staves|Warstaves|Quarterstaves|Two Hand (Swords|Axes|Maces)|Crossbows|Talismans|Fishing Rods)$/, 'two'],
	[/^(Shields|Bucklers|Foci|Quivers)$/, 'off'],
	[/^Helmets$/, ['Helmet']],
	[/^Body Armours$/, ['Body Armour']],
	[/^Gloves$/, ['Gloves']],
	[/^Boots$/, ['Boots']],
	[/^Amulets$/, ['Amulet']],
	[/^Rings$/, ['Ring 1', 'Ring 2', 'Ring 3']],
	[/^Belts$/, ['Belt']],
	[/^Life Flasks$/, ['Flask 1']],
	[/^Mana Flasks$/, ['Flask 2']],
	[/^Charms$/, ['Charm 1', 'Charm 2', 'Charm 3']]
]
/** PoB outputs the tool compares. Higher is better, except for skill costs. */
const TRACKED = [
	'CombinedDPS',
	'FullDPS',
	'TotalEHP',
	'PhysicalMaximumHitTaken',
	'FireMaximumHitTaken',
	'ColdMaximumHitTaken',
	'LightningMaximumHitTaken',
	'ChaosMaximumHitTaken',
	'Life',
	'EnergyShield',
	'Mana',
	'SpiritUnreserved',
	'Armour',
	'Evasion',
	'FireResist',
	'ColdResist',
	'LightningResist',
	'ChaosResist',
	'BlockChance',
	'EffectiveMovementSpeedMod',
	'Str',
	'Dex',
	'Int',
	// Skill cost per use and per second. PoB names energy shield costs ES.
	...['Life', 'Mana', 'ES'].flatMap(pool => [`${pool}Cost`, `${pool}PerSecondCost`]),
	// Recovery per second from leech, regeneration and hits.
	...['Life', 'Mana', 'EnergyShield'].flatMap(pool =>
		['LeechGainRate', 'RegenRecovery', 'OnHitRate'].map(field => pool + field)
	)
]
const LOWER = new Set(TRACKED.filter(stat => stat.endsWith('Cost')))
// Faster attacks and casts raise these with every damage gain. The table shows them, but the verdict ignores them.
const RATES = new Set(['Life', 'Mana', 'ES'].map(pool => `${pool}PerSecondCost`))
/** Everything the trial reads back from PoB: the tracked stats and the inputs of resources(), mappingPlan() and the blockers. */
const STATS = [
	...new Set([
		...TRACKED,
		...['Str', 'Dex', 'Int'].map(attribute => `Req${attribute}`),
		...['Life', 'Mana', 'ES'].flatMap(pool => [`${pool}PercentCost`, `${pool}PercentPerSecondCost`]),
		...['Life', 'Mana', 'EnergyShield'].flatMap(pool => [`Net${pool}Regen`, `${pool}OnHit`, `${pool}OnKill`]),
		...elements.flatMap(element => [`${element}ResistOverCap`, `Missing${element}Resist`]),
		'LifeUnreserved',
		'ManaUnreserved',
		'ManaCostPayablePool',
		'Speed'
	])
]

/** Reads a copied item. Returns an error message, empty for empty text, for anything Vaalglass cannot equip. */
export function readDrop(input: string): Drop | { error: string } {
	const text = input
		.replace(/\r/g, '')
		.split('\n')
		.map(line => line.trim())
		// Ctrl+Alt+C adds affix headers in braces and each roll's range, as in 84(80-89).
		.filter(line => !/^\{.*\}$/.test(line))
		.map(line => line.replace(/(\d)\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/g, '$1'))
		.join('\n')
		.trim()
	if (!text) return { error: '' }
	const lines = text.split('\n')
	const field = (key: string) => lines.find(line => line.startsWith(`${key}: `))?.slice(key.length + 2)
	const itemClass = field('Item Class')
	const rarity = field('Rarity')
	if (!(itemClass && rarity))
		return {
			error: 'This is not a copied item. Hover the item in game or on the trade site, press Ctrl+C and paste.'
		}
	const gear = GEAR.find(([pattern]) => pattern.test(itemClass))?.[1]
	if (!gear)
		return {
			error: `Vaalglass cannot equip ${itemClass}. Paste a weapon, armour piece, ring, amulet, belt, flask or charm.`
		}
	if (
		lines[0] !== `Item Class: ${itemClass}` ||
		lines[1] !== `Rarity: ${rarity}` ||
		!lines.some(line => /^-{4,}$/.test(line)) ||
		lines.slice(2).some(line => /^(Item Class|Rarity): /.test(line))
	)
		return { error: 'Paste one complete item at a time.' }
	if (lines.includes('Unidentified')) return { error: 'Identify the item first. PoB cannot read hidden modifiers.' }
	const [name, base = name] = text
		.split(/\n-{4,}\n/)[0]
		.split('\n')
		.filter(line => !line.includes(': '))
	if (!name) return { error: 'The copy has no item name. Copy the whole item again.' }
	const requires = lines.filter(line => /^(Requires|Level|Str|Dex|Int):? /.test(line)).join(', ')
	const attributes: Drop['attributes'] = {}
	for (const [, value, attribute, key, keyed] of requires.matchAll(
		/(\d+)(?: \(\w+\))? (Str|Dex|Int)\b|\b(Str|Dex|Int): (\d+)/g
	))
		attributes[(attribute ?? key) as Attribute] = Number(value ?? keyed)
	return {
		text,
		itemClass,
		rarity,
		name,
		base,
		gear,
		level: Number(/\bLevel:? (\d+)/.exec(requires)?.[1] ?? 0),
		attributes
	}
}

export const activeItems = (build: NormalizedBuild) =>
	new Map((build.itemSets.find(set => set.id === build.active.items)?.items ?? []).map(item => [item.slot, item]))

export function slotLabel(slot: string) {
	const set = setIndex(slot)
	if (set < 0) return slot
	return `${slot === WEAPON_SETS[set][0] ? 'Main hand' : 'Off hand'} · set ${ROMAN[set]}`
}

// Giant's Blood lets these three classes keep the off hand or use it for a second weapon.
function oneHanded(drop: Drop, build: NormalizedBuild, set: number) {
	return (
		drop.gear === 'one' || (/^Two Hand (Axes|Swords|Maces)$/.test(drop.itemClass) && allocated(build, '32349', set))
	)
}

/** Slots the item fits, best first, and the one to try: the active weapon set, or an empty ring or charm slot. */
export function fits(drop: Drop, build: NormalizedBuild) {
	const items = activeItems(build)
	const active = build.itemSets.find(set => set.id === build.active.items)?.weaponSet || 1
	const { gear } = drop
	if (typeof gear === 'string') {
		const sets = [1, 2, 3]
			.filter(set => set !== 3 || active === 3 || WEAPON_SETS[2].some(slot => items.has(slot)))
			.sort((a, b) => Number(b === active) - Number(a === active))
		const slots = sets.flatMap(set => {
			const [main, off] = WEAPON_SETS[set - 1]
			return oneHanded(drop, build, set) ? [main, off] : gear === 'two' ? [main] : [off]
		})
		return { slots, slot: slots[0] }
	}
	// Ring 3 only exists with some passives, so offer it only when the build wears one there.
	const slots = gear.filter(slot => slot !== 'Ring 3' || items.has(slot))
	return { slots, slot: slots.find(slot => !items.has(slot)) ?? slots[0] }
}

function edit(build: NormalizedBuild, edits: BuildEdit[]) {
	for (const entry of edits) {
		const checked = buildEdit.safeParse(entry)
		if (!checked.success) throw new Error(checked.error.issues[0]?.message ?? 'Vaalglass cannot store this item.')
	}
	return editBuild(build.xml, edits)
}

const same = (a: Stats, b: Stats) =>
	Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => a[key] === b[key])
const round = (value: number) => Math.round(value * 100) / 100
export const setLabel = (weaponSet: number) => `Weapon set ${ROMAN[weaponSet - 1]}`
const activeSet = (build: NormalizedBuild) => build.itemSets.find(set => set.id === build.active.items)?.weaponSet || 1
type Options = Parameters<typeof engineOptions>[1]
type Calculation = Awaited<ReturnType<Calculator>>[number]
type TrialResult = NonNullable<Calculation['trials']>['items'][number]

export const OLD_CALCULATOR =
	'This calculator release returns no results for this check. It needs a calculator release built from this version of Vaalglass. No result was given.'
const ONE_SET = 'Other weapon sets: this calculator release checked one weapon set. A newer release checks every set.'
const OLD_ITEMS = 5

/**
 * Weapon sets with an enabled active skill, each with the skill group to check there: `skill` when that set uses it,
 * else the set's first group. Groups count from 1 as saved.
 */
export function skillSets(build: NormalizedBuild, skill = build.mainSkill?.index) {
	const groups = build.skillSets.find(set => set.id === build.active.skills)?.groups ?? []
	return [1, 2, 3].flatMap(weaponSet => {
		const enabled = groups.flatMap((group, at) =>
			group.enabled && group.weaponSets.includes(weaponSet) && group.gems.some(gem => gem.enabled && !gem.support)
				? [at + 1]
				: []
		)
		return enabled.length ? [{ weaponSet, skill: skill && enabled.includes(skill) ? skill : enabled[0] }] : []
	})
}

function compare(before: Stats, after: Stats) {
	const rows = TRACKED.filter(stat => stat in before || stat in after).map(stat => {
		const baseline = before[stat] ?? null
		const value = after[stat] ?? null
		const difference = baseline === null || value === null ? null : round(value - baseline)
		return {
			stat,
			better: LOWER.has(stat) ? ('lower' as const) : ('higher' as const),
			baseline,
			candidate: value,
			difference,
			percent: difference === null || !baseline ? null : (difference / Math.abs(baseline)) * 100
		}
	})
	const change = (row: (typeof rows)[number]) => (row.difference ?? 0) * (row.better === 'lower' ? -1 : 1)
	const counted = rows.filter(row => !RATES.has(row.stat))
	return {
		rows,
		gains: counted.filter(row => change(row) > 0).map(row => row.stat),
		losses: counted.filter(row => change(row) < 0).map(row => row.stat)
	}
}

function blockers(drop: Drop, before: Stats, after: Stats, label: string) {
	const lines: string[] = []
	for (const attribute of ['Str', 'Dex', 'Int'] as const) {
		const has = after[attribute]
		if (has === undefined) continue
		const need = Math.max(after[`Req${attribute}`] ?? 0, drop.attributes[attribute] ?? 0)
		// A shortfall the build already had is not this item's fault.
		const had = (before[`Req${attribute}`] ?? 0) - (before[attribute] ?? 0)
		if (need - has > Math.max(0, had))
			lines.push(
				`${label}: Needs ${round(need - has)} more ${attribute}: ${need} required, ${round(has)} with this item.`
			)
	}
	const spirit = after.SpiritUnreserved
	if (spirit < 0 && spirit < Math.min(0, before.SpiritUnreserved ?? 0))
		lines.push(`${label}: Reserves ${round(-spirit)} more Spirit than the build has.`)
	// A skill cannot be used when one use costs more than the pool can pay.
	for (const [cost, pool, name] of [
		['ManaCost', 'ManaCostPayablePool', 'Mana'],
		['LifeCost', 'LifeUnreserved', 'Life'],
		['ESCost', 'EnergyShield', 'Energy Shield']
	] as const) {
		const over = (stats: Stats) => (stats[cost] ?? 0) > (stats[pool] ?? Number.POSITIVE_INFINITY)
		if (over(after) && !over(before))
			lines.push(
				`${label}: One use costs ${round(after[cost])} ${name}, more than the ${round(after[pool])} available.`
			)
	}
	return lines
}

type Prepared = { text: string; drop: Drop; freed: Item[]; edits: BuildEdit[]; candidate: NormalizedBuild }

function prepare(build: NormalizedBuild, text: string, slot: string): Prepared {
	const drop = readDrop(text)
	if ('error' in drop) throw new Error(drop.error || 'Paste an item first.')
	if (!fits(drop, build).slots.includes(slot)) throw new Error(`${drop.name} does not fit ${slotLabel(slot)}.`)
	const items = activeItems(build)
	if (items.get(slot)?.text === drop.text) throw new Error(`${drop.name} is already in ${slotLabel(slot)}.`)
	const set = build.active.items || '1'
	const weaponSet = setIndex(slot) + 1
	const pair = WEAPON_SETS[weaponSet - 1]
	const off = pair?.[0] === slot ? items.get(pair[1]) : undefined
	// A bow keeps its quiver. Other weapons cannot use one.
	const freed: Item[] =
		off && (/Quiver/i.test(off.base) ? drop.itemClass !== 'Bows' : !oneHanded(drop, build, weaponSet)) ? [off] : []
	const edits: BuildEdit[] = [
		{ op: 'item', set, slot, text: drop.text },
		...freed.map(item => ({ op: 'item' as const, set, slot: item.slot, text: null }))
	]
	const candidate = edit(build, edits)
	if (activeItems(candidate).get(slot)?.text !== drop.text)
		throw new Error(`Vaalglass could not place ${drop.name} in ${slotLabel(slot)}.`)
	return { text, drop, freed, edits, candidate }
}

type Check =
	| (ReturnType<typeof compare> & {
			weapon_set: number
			skill?: string
			blockers: string[]
			before: Stats
			after: Stats
	  })
	| { weapon_set: number; error: string }

function judge(
	build: NormalizedBuild,
	slot: string,
	{ drop, freed, edits, candidate }: Prepared,
	trial: TrialResult,
	sets: { weaponSet: number; skill?: number }[],
	result: Calculation
) {
	const baseline = result.trials?.baseline ?? []
	const checks = sets.flatMap(({ weaponSet }, index): Check[] => {
		const before = baseline[index]
		const after = trial.sets?.[index]
		// Sets the build cannot use are not checked.
		if (/is not available/.test(before?.error ?? '')) return []
		if (!(before?.stats && after?.stats))
			return [
				{
					weapon_set: weaponSet,
					error: trial.error ?? after?.error ?? before?.error ?? 'PoB returned no result.'
				}
			]
		if (before.skill !== after.skill)
			return [
				{
					weapon_set: weaponSet,
					error: 'This swap changes the active skill. Compare the builds in Combat instead.'
				}
			]
		return [
			{
				weapon_set: weaponSet,
				skill: after.skill,
				...compare(before.stats, after.stats),
				blockers: blockers(drop, before.stats, after.stats, setLabel(weaponSet)),
				before: before.stats,
				after: after.stats
			}
		]
	})
	const [own, ...others] = checks
	if ('error' in own && !trial.error) throw new Error(own.error)
	const main = 'error' in own ? undefined : own
	const measured = others.flatMap(check => ('error' in check ? [] : [check]))
	// Other sets add only the changes that differ from the item's own set.
	const extra = (key: 'gains' | 'losses') =>
		measured.flatMap(check =>
			check[key]
				.filter(stat => !main?.[key].includes(stat))
				.map(stat => `${stat} · set ${ROMAN[check.weapon_set - 1]}`)
		)
	const gains = main ? [...main.gains, ...extra('gains')] : []
	const losses = main ? [...main.losses, ...extra('losses')] : []
	const found = [
		...(drop.level > build.level ? [`Needs level ${drop.level}. The build is level ${build.level}.`] : []),
		...[main, ...measured].flatMap(check => check?.blockers ?? [])
	]
	const before = main?.before ?? baseline[0]?.stats ?? {}
	const after = main?.after ?? before
	const weaponSet = sets[0].weaponSet
	const { verified } = trial
	return {
		source: build.xml,
		drop,
		slot,
		replaced: activeItems(build).get(slot),
		freed,
		candidate,
		/** Build edits that equip the item, for export_pob. */
		edits,
		verified,
		verdict: !verified
			? ('unverified' as const)
			: found.length
				? ('blocked' as const)
				: gains.length && losses.length
					? ('tradeoff' as const)
					: gains.length
						? ('upgrade' as const)
						: losses.length
							? ('downgrade' as const)
							: ('same' as const),
		rows: main?.rows ?? [],
		gains,
		losses,
		gaps: main ? mappingPlan(after, candidate, weaponSet).gaps : [],
		blockers: found,
		/** Every checked weapon set. The item's own set comes first. */
		weapon_sets: checks.map(check =>
			'error' in check ? check : (({ before: _, after: __, ...rest }) => rest)(check)
		),
		skipped: trial.error
			? []
			: checks.flatMap(check => ('error' in check ? [`${setLabel(check.weapon_set)}: ${check.error}`] : [])),
		calculation_error: trial.error ?? null,
		unsupported: trial.unsupported,
		resources: { baseline: resources({ stats: before }), candidate: resources({ stats: after }) },
		calculation_warnings: result.unsupported,
		assumptions: result.assumptions,
		skill: main?.skill ?? result.skill,
		weaponSet,
		version: result.version
	}
}

/**
 * Tries one item with a calculator release built before trials, as Vaalglass did before: `before` is that release's
 * answer to the trial job, a plain calculation of the build. Two more jobs calculate the build with the item and with
 * the slot empty. Returns `before` with the trial it could not give, for the first weapon set only.
 */
async function single(
	build: NormalizedBuild,
	slot: string,
	{ freed, candidate }: Prepared,
	before: Calculation,
	job: (target: NormalizedBuild) => Job,
	calculate: Calculator
): Promise<Calculation> {
	const set = build.active.items || '1'
	const clear = (target: string): BuildEdit => ({ op: 'item', set, slot: target, text: null })
	const control =
		activeItems(build).has(slot) || freed.length
			? edit(build, [clear(slot), ...freed.map(item => clear(item.slot))])
			: undefined
	const [after, empty = before] = await calculate([candidate, ...(control ? [control] : [])].map(job))
	// PoB names the item and slot of each line it cannot model.
	const marker = `(${slot}): `
	return {
		...before,
		unsupported: [...new Set([...before.unsupported, ...after.unsupported])],
		trials: {
			baseline: [{ weaponSet: before.weaponSet, skill: before.skill, stats: before.stats }],
			items: [
				{
					sets: [
						after.weaponSet === before.weaponSet
							? { weaponSet: after.weaponSet, skill: after.skill, stats: after.stats }
							: {
									weaponSet: after.weaponSet,
									error: 'This swap changes the active weapon set. Compare the builds in Combat instead.'
								}
					],
					verified: !same(after.stats, empty.stats),
					unsupported: after.unsupported
						.filter(line => line.includes(marker))
						.map(line => line.slice(line.indexOf(marker) + marker.length))
				}
			]
		}
	}
}

const RANK = ['upgrade', 'tradeoff', 'same', 'downgrade', 'blocked', 'unverified']

/**
 * Calculates the build with each copied item in one slot, in one calculator job, and ranks the results: verdict first,
 * then the CombinedDPS change on the first set, which is a weapon's own set or else the active one. A weapon is checked
 * on its own set. Other gear is also checked on each set with an enabled skill. A run with the slot empty proves that
 * PoB used each item. A calculator release built before trials can check one item, on the first set only.
 * The build itself never changes: apply `edits` or `candidate` to keep an item.
 */
export async function tryDrops(
	{ build, texts, slot, options }: { build: NormalizedBuild; texts: string[]; slot: string; options?: Options },
	calculate: Calculator
) {
	const own = setIndex(slot) + 1
	if (own && options?.weapon_set && own !== options.weapon_set)
		throw new Error('Choose a slot on the selected weapon set.')
	const weaponSet = own || options?.weapon_set || activeSet(build)
	const available = skillSets(build)
	const skill =
		options?.skill ?? available.find(entry => entry.weaponSet === weaponSet)?.skill ?? build.mainSkill?.index
	const sets = [{ weaponSet, skill }, ...(own ? [] : available.filter(entry => entry.weaponSet !== weaponSet))]
	const prepared = texts.map(text => {
		try {
			return prepare(build, text, slot)
		} catch (error) {
			return { text, error: error instanceof Error ? error.message : 'Vaalglass cannot try this item.' }
		}
	})
	const ready = prepared.flatMap(entry => ('error' in entry ? [] : [entry]))
	const job = (target: NormalizedBuild) =>
		engineOptions(target, { clean: false, ...options, build: target.xml, weapon_set: weaponSet, skill })
	const [first] = ready.length
		? await calculate([
				{
					...job(build),
					trials: {
						slot,
						items: ready.map(entry => ({
							text: entry.drop.text,
							clear: entry.freed.map(item => item.slot)
						})),
						sets,
						stats: STATS
					}
				}
			])
		: []
	const old = first && !first.trials
	let result = first
	// shortcut: an older calculator needs two more jobs per item, so it takes 5 items at most. Remove this path when no
	// calculator release built before trials is live.
	if (old && ready.length <= OLD_ITEMS) {
		const answers: Calculation[] = []
		for (const entry of ready) answers.push(await single(build, slot, entry, first, job, calculate))
		result = {
			...answers[0],
			unsupported: [...new Set(answers.flatMap(answer => answer.unsupported))],
			trials: {
				baseline: answers[0].trials?.baseline ?? [],
				items: answers.flatMap(answer => answer.trials?.items ?? [])
			}
		}
	}
	const checked = old ? sets.slice(0, 1) : sets
	const trials = result?.trials
	if (result && !(trials && trials.items.length === ready.length))
		throw new Error(old ? `${OLD_CALCULATOR} Until then, try up to ${OLD_ITEMS} items at a time.` : OLD_CALCULATOR)
	if (trials && !trials.baseline[0]?.stats) throw new Error(trials.baseline[0]?.error ?? 'PoB returned no result.')
	const results = prepared.map(entry => {
		if ('error' in entry) return entry
		try {
			const trial = judge(build, slot, entry, trials!.items[ready.indexOf(entry)], checked, result)
			return checked.length < sets.length ? { ...trial, skipped: [...trial.skipped, ONE_SET] } : trial
		} catch (error) {
			return { text: entry.text, error: error instanceof Error ? error.message : 'PoB returned no result.' }
		}
	})
	const rank = (entry: (typeof results)[number]) =>
		'error' in entry
			? [RANK.length, 0]
			: [RANK.indexOf(entry.verdict), -(entry.rows.find(row => row.stat === 'CombinedDPS')?.difference ?? 0)]
	return results
		.map(entry => ({ entry, key: rank(entry) }))
		.sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1])
		.map(({ entry }) => entry)
}

/** Tries one copied item in one slot. See tryDrops. */
export async function tryDrop(
	{ build, text, slot, options }: { build: NormalizedBuild; text: string; slot: string; options?: Options },
	calculate: Calculator
) {
	const [result] = await tryDrops({ build, texts: [text], slot, options }, calculate)
	if ('error' in result) throw new Error(result.error)
	return result
}
export type Trial = Awaited<ReturnType<typeof tryDrop>>
