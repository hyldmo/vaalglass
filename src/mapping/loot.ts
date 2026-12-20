import type { BuildEdit, Item, NormalizedBuild } from '../../workers/src/build'
import { buildEdit, editBuild } from '../../workers/src/build/model'
import { WEAPON_SETS } from '../../workers/src/build/slots'
import { engineOptions } from '../../workers/src/combat/service'
import { allocated, mappingPlan } from '../../workers/src/companion/mapping'
import type { Calculator } from '../../workers/src/engine'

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
/** PoB outputs the tool reports, all higher-is-better. */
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
	'Int'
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

/**
 * Calculates the build as it is and with the copied item in one slot, in the same calculator run. A third run with the
 * slot empty proves that PoB used the item. The build itself never changes: apply `candidate` to keep the item.
 */
export async function tryDrop(
	{ build, text, slot }: { build: NormalizedBuild; text: string; slot: string },
	calculate: Calculator
) {
	const drop = readDrop(text)
	if ('error' in drop) throw new Error(drop.error || 'Paste an item first.')
	if (!fits(drop, build).slots.includes(slot)) throw new Error(`${drop.name} does not fit ${slotLabel(slot)}.`)
	const items = activeItems(build)
	const replaced = items.get(slot)
	if (replaced?.text === drop.text) throw new Error(`${drop.name} is already in ${slotLabel(slot)}.`)
	const set = build.active.items || '1'
	const clear = (target: string): BuildEdit => ({ op: 'item', set, slot: target, text: null })
	const weaponSet = setIndex(slot) + 1
	const pair = WEAPON_SETS[weaponSet - 1]
	const off = pair?.[0] === slot ? items.get(pair[1]) : undefined
	// A bow keeps its quiver. Other weapons cannot use one.
	const freed: Item[] =
		off && (/Quiver/i.test(off.base) ? drop.itemClass !== 'Bows' : !oneHanded(drop, build, weaponSet)) ? [off] : []
	const extra = freed.map(item => clear(item.slot))
	const candidate = edit(build, [{ op: 'item', set, slot, text: drop.text }, ...extra])
	if (activeItems(candidate).get(slot)?.text !== drop.text)
		throw new Error(`Vaalglass could not place ${drop.name} in ${slotLabel(slot)}.`)
	const control = replaced || extra.length ? edit(build, [clear(slot), ...extra]) : undefined

	const [before, after, empty = before] = await calculate(
		[build, candidate, ...(control ? [control] : [])].map(entry =>
			engineOptions(entry, { build: entry.xml, clean: false, weapon_set: weaponSet || undefined })
		)
	)
	if (before.skill !== after.skill || before.weaponSet !== after.weaponSet)
		throw new Error('This swap changes the active skill or weapon set. Compare the builds in Combat instead.')

	const rows = TRACKED.filter(stat => stat in before.stats || stat in after.stats).map(stat => {
		const baseline = before.stats[stat] ?? null
		const value = after.stats[stat] ?? null
		const difference = baseline === null || value === null ? null : round(value - baseline)
		return {
			stat,
			baseline,
			candidate: value,
			difference,
			percent: difference === null || !baseline ? null : (difference / Math.abs(baseline)) * 100
		}
	})
	const gains = rows.filter(row => (row.difference ?? 0) > 0).map(row => row.stat)
	const losses = rows.filter(row => (row.difference ?? 0) < 0).map(row => row.stat)

	const blockers: string[] = []
	if (drop.level > build.level) blockers.push(`Needs level ${drop.level}. The build is level ${build.level}.`)
	for (const attribute of ['Str', 'Dex', 'Int'] as const) {
		const has = after.stats[attribute]
		if (has === undefined) continue
		const need = Math.max(after.stats[`Req${attribute}`] ?? 0, drop.attributes[attribute] ?? 0)
		// A shortfall the build already had is not this item's fault.
		const had = (before.stats[`Req${attribute}`] ?? 0) - (before.stats[attribute] ?? 0)
		if (need - has > Math.max(0, had))
			blockers.push(
				`Needs ${round(need - has)} more ${attribute}: ${need} required, ${round(has)} with this item.`
			)
	}
	const spirit = after.stats.SpiritUnreserved
	if (spirit < 0 && spirit < Math.min(0, before.stats.SpiritUnreserved ?? 0))
		blockers.push(`Reserves ${round(-spirit)} more Spirit than the build has.`)

	// PoB names the item and slot of each line it cannot model.
	const unsupported = after.unsupported
		.filter(line => line.includes(`(${slot}): `))
		.map(line => line.slice(line.indexOf(`(${slot}): `) + slot.length + 4))
	const verified = !same(after.stats, empty.stats)
	return {
		source: build.xml,
		drop,
		slot,
		replaced,
		freed,
		candidate,
		verified,
		verdict: !verified
			? ('unverified' as const)
			: blockers.length
				? ('blocked' as const)
				: gains.length && losses.length
					? ('tradeoff' as const)
					: gains.length
						? ('upgrade' as const)
						: losses.length
							? ('downgrade' as const)
							: ('same' as const),
		rows,
		gains,
		losses,
		gaps: mappingPlan(after.stats, candidate, after.weaponSet).gaps,
		blockers,
		unsupported,
		assumptions: after.assumptions,
		skill: after.skill,
		weaponSet: after.weaponSet,
		version: after.version
	}
}
export type Trial = Awaited<ReturnType<typeof tryDrop>>
