// F7 on a rare item prices it from StashSage's dated comparisons. The helper and the Price page filter the listings that
// the server got from StashSage (stashsage.ts) locally, so editing filters sends no requests.
/** A modifier: its text with # for each number, its value and the text as shown. */
export type Mod = { pattern: string; value: number; display: string }
export type Item = {
	itemClass: string
	name: string
	base: string
	/** Physical damage per second, for weapons that deal physical damage. */
	pdps?: number
	mods: Mod[]
}
/**
 * A saved listing, nearest first. The price is in exalted orbs, or null when it is missing or unusable. Mods and DPS
 * are undefined when StashSage did not send them, so they stay unknown instead of counting as zero.
 */
export type Listing = {
	name: string
	base?: string
	category?: string
	price: number | null
	pdps?: number
	mods?: Mod[]
}
export type Check = {
	/** The trade league name, or empty when no supported league was found. */
	league: string
	item: Item
	/** When StashSage assembled the market data, or null when it did not say. */
	asOf: string | null
	/** StashSage's own model value in exalted orbs, the Discord bot's first prediction. */
	estimate?: number
	listings: Listing[]
	/** Why StashSage returned no listings. */
	error?: string
	checkedAt: number
}
export type Stat = {
	key: string
	label: string
	unit: '' | '%'
	/** Undefined when the value is unknown, such as a listing without DPS figures. */
	read: (entry: { pdps?: number; mods?: Mod[] }) => number | undefined
}
export type Filter = { on: boolean; min?: number; max?: number }
export type Filters = Record<string, Filter>

/** StashSage writes `# to maximum life` where the game writes `+84 to maximum Life`. Both give the same key. */
export const normal = (pattern: string) => pattern.toLowerCase().replace(/^\+/, '')
const LIFE = '# to maximum life'
const TOTAL_RES = 'total-res'
const PDPS = 'pdps'
// Fewer listings than this give individual asks and no range, so one odd listing cannot set a price.
const MIN_RANGE = 4
const TRADE_STATS: Record<string, string> = {
	[TOTAL_RES]: 'pseudo.pseudo_total_elemental_resistance',
	[LIFE]: 'explicit.stat_3299347043',
	'#% to fire resistance': 'explicit.stat_3372524247',
	'#% to cold resistance': 'explicit.stat_4220027924',
	'#% to lightning resistance': 'explicit.stat_1671376347',
	'#% to chaos resistance': 'explicit.stat_2923486259',
	'# to level of all melee skills': 'explicit.stat_9187492',
	'# to level of all attack skills': 'explicit.stat_3035140377',
	'# to level of all spell skills': 'explicit.stat_124131830',
	'# to level of all projectile skills': 'explicit.stat_1202301673',
	'# to level of all minion skills': 'explicit.stat_2162097452',
	'#% increased movement speed': 'explicit.stat_2250533757',
	'#% increased physical damage': 'explicit.stat_1509134228'
}

const numbers = (line: string) => line.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? []

/** Sums modifiers with the same pattern, such as a rune and an explicit fire resistance. */
export function combine(mods: Mod[]) {
	const found = new Map<string, Mod>()
	for (const mod of mods) {
		const seen = found.get(normal(mod.pattern))
		found.set(normal(mod.pattern), seen ? { ...seen, value: seen.value + mod.value } : mod)
	}
	return [...found.values()]
}

/** Rolls from modifier lines. Property lines and lines without a number are skipped. */
function rolls(lines: string[]) {
	return combine(
		lines
			.filter(line => !(line.includes(': ') || line.startsWith('{')) && /\d/.test(line))
			.map(line => {
				// Advanced copies add each roll's range, as in 42(40-49)% increased Physical Damage.
				const display = line
					.replace(/\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/g, '')
					.replace(/ \((implicit|rune|enchant|crafted|desecrated|fractured)\)$/, '')
				const values = numbers(display)
				return {
					pattern: display.replace(/\d+(?:\.\d+)?/g, '#'),
					value: values.reduce((sum, value) => sum + value, 0) / values.length,
					display
				}
			})
	)
}

const RANGE = /\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g
const ranged = (line: string) => /\(-?\d+(?:\.\d+)?--?\d+(?:\.\d+)?\)/.test(line)
// PoB writes a roll as {range:0.5}+(60-80) to maximum Life. The range picks the value between the bounds.
function resolve(line: string) {
	const range = Number(/\{range:([\d.]+)\}/.exec(line)?.[1] ?? 0.5)
	return line.replace(/^(\{[^}]*\})+/, '').replace(RANGE, (_, min: string, max: string) => {
		const digits = Math.max(...[min, max].map(value => value.split('.')[1]?.length ?? 0))
		return (Number(min) + (Number(max) - Number(min)) * range).toFixed(digits)
	})
}

/**
 * The rolls of a Path of Building item. Implicit, rune and enchant lines are left out: they come with a base or a socket.
 * `varying` keeps only the lines with a (min-max) range, a unique's variable rolls, when the text has any.
 */
export function buildRolls(text: string, varying = false) {
	const lines = text.split('\n').map(line => line.trim())
	const at = lines.findIndex(line => line.startsWith('Implicits: '))
	// PoB tags a line with the versions or variants of the item that have it. It selects the last one unless the
	// text names another, so the rolls of the other versions must not count.
	const picks = (kind: string) => {
		const named = lines.flatMap(
			line => new RegExp(`^Selected (?:Alt )?${kind}(?: \\w+)?: (\\d+)`).exec(line)?.[1] ?? []
		)
		return named.length ? named : [String(lines.filter(line => line.startsWith(`${kind}: `)).length)]
	}
	const chosen: Record<string, string[]> = { version: picks('Version'), variant: picks('Variant') }
	const mods = lines
		.slice(at + 1 + (Number(lines[at]?.slice(11)) || 0))
		.filter(line =>
			[...line.matchAll(/\{(version|variant):([\d,]+)\}/g)].every(([, kind, list]) =>
				list.split(',').some(id => chosen[kind].includes(id))
			)
		)
	return rolls((varying && mods.some(ranged) ? mods.filter(ranged) : mods).map(resolve))
}

/** Reads the text that Ctrl+C copies from a rare item in Path of Exile 2. Null for anything else or an incomplete copy. */
export function readItem(text: string): Item | null {
	const sections = text
		.replace(/\r/g, '')
		.split(/\n-{8,}\n/)
		.map(section =>
			section
				.split('\n')
				.map(line => line.trim())
				.filter(Boolean)
		)
	const head = sections[0] ?? []
	const field = (key: string) => head.find(line => line.startsWith(`${key}: `))?.slice(key.length + 2)
	const [name, base] = head.filter(line => !line.includes(': '))
	const level = sections.findIndex(section => section.some(line => line.startsWith('Item Level: ')))
	const itemClass = field('Item Class')
	if (field('Rarity') !== 'Rare' || !itemClass || /^Waystones?$/i.test(itemClass) || !base || level < 0) return null
	const physical = /^Physical Damage: (\d+)-(\d+)/m.exec(text)
	const speed = /^Attacks per Second: ([\d.]+)/m.exec(text)
	return {
		itemClass,
		name,
		base,
		pdps:
			physical && speed
				? Math.round(((Number(physical[1]) + Number(physical[2])) / 2) * Number(speed[1]) * 10) / 10
				: undefined,
		mods: rolls(sections.slice(level + 1).flat())
	}
}

const simple = (text: string) =>
	text
		.toLowerCase()
		.replace(/[^a-z]/g, '')
		.replace(/s$/, '')
/** Whether StashSage says the listing has the item's base or class. Only these listings set a range. */
export const verified = (item: Item, listing: Listing) =>
	(listing.base !== undefined && simple(listing.base) === simple(item.base)) ||
	(listing.category !== undefined && simple(listing.category) === simple(item.itemClass))

/** Elemental resistance from one roll: each element of a pair counts once, all elements three times, chaos never. */
function resistance(pattern: string, value: number) {
	const target = /^#% to (.+) resistances?$/.exec(normal(pattern))?.[1]
	if (!target || target.includes('maximum')) return 0
	return target === 'all elemental' ? value * 3 : value * (target.match(/\b(fire|cold|lightning)\b/g)?.length ?? 0)
}

const label = (pattern: string) =>
	pattern.replace(/^[+-]?#%? (to )?/, '').replace(/^./, letter => letter.toUpperCase()) || pattern

/** Every stat on the item or its listings. A listing without rolls or DPS figures reads as unknown, not zero. */
export function statsFor(check: { item: Pick<Item, 'pdps' | 'mods'>; listings: Pick<Listing, 'mods'>[] }): Stat[] {
	const stats: Stat[] = []
	if (check.item.pdps) stats.push({ key: PDPS, label: 'Physical DPS', unit: '', read: entry => entry.pdps })
	const patterns = new Map<string, string>()
	for (const mod of [check.item.mods, ...check.listings.map(listing => listing.mods ?? [])].flat())
		if (!patterns.has(normal(mod.pattern))) patterns.set(normal(mod.pattern), mod.pattern)
	if ([...patterns.values()].some(pattern => resistance(pattern, 1) > 0))
		stats.push({
			key: TOTAL_RES,
			label: 'Total elemental resistance',
			unit: '%',
			read: entry => entry.mods?.reduce((sum, mod) => sum + resistance(mod.pattern, mod.value), 0)
		})
	for (const [key, pattern] of patterns)
		stats.push({
			key,
			label: label(pattern),
			unit: pattern.includes('#%') ? '%' : '',
			read: entry => entry.mods && (entry.mods.find(mod => normal(mod.pattern) === key)?.value ?? 0)
		})
	return stats
}

/**
 * The suggested filters: physical DPS for weapons with physical damage, otherwise life and total elemental resistance.
 * Each starts at 95% of the item's own value. Every other stat starts off.
 */
export function defaults(check: Pick<Check, 'item' | 'listings'>): Filters {
	const stats = statsFor(check)
	const own = (key: string) => stats.find(stat => stat.key === key)?.read(check.item) ?? 0
	// shortcut: elemental weapons also start on physical DPS. Add elemental DPS once StashSage's dps fields are verified.
	let keys = check.item.pdps ? [PDPS] : [LIFE, TOTAL_RES].filter(key => own(key) > 0)
	if (!keys.length) keys = check.item.mods.slice(0, 2).map(mod => normal(mod.pattern))
	return Object.fromEntries(keys.map(key => [key, { on: true, min: Math.floor(own(key) * 0.95) }]))
}

const exalts = (price: number) => String(Number(price.toPrecision(3)))
/** Text for an ask in exalted orbs. */
export const ask = (price: number | null) => (price === null ? 'No price' : `${exalts(price)} ex`)
/** Text for a range of asks, such as 12–16 ex. */
export const span = ([low, high]: readonly [number, number]) => `${exalts(low)}–${exalts(high)} ex`

/**
 * Filters the saved listings. A range needs an active bound, a snapshot date and four priced matches that StashSage
 * placed on the same base or class. It covers the middle half of their asks. An unknown value never passes a bound.
 */
export function evaluate(check: Check, filters: Filters) {
	const stats = statsFor(check)
	const active = stats.filter(stat => filters[stat.key]?.on)
	const invalid = active.some(stat => {
		const { min, max } = filters[stat.key]
		return min !== undefined && max !== undefined && min > max
	})
	const bounded = active.filter(stat => filters[stat.key].min !== undefined || filters[stat.key].max !== undefined)
	const matches = invalid
		? []
		: check.listings.filter(listing =>
				bounded.every(stat => {
					const value = stat.read(listing)
					const { min = -Infinity, max = Infinity } = filters[stat.key]
					return value !== undefined && value >= min && value <= max
				})
			)
	const prices = matches
		.flatMap(listing => (listing.price !== null && verified(check.item, listing) ? [listing.price] : []))
		.sort((a, b) => a - b)
	const unverifiable = bounded.filter(stat => check.listings.every(listing => stat.read(listing) === undefined))
	const reason = check.error
		? 'Price unavailable'
		: invalid
			? 'Check your limits'
			: !bounded.length
				? 'No filters selected'
				: unverifiable.length && check.listings.length
					? `Saved listings cannot verify ${unverifiable.map(stat => stat.label).join(', ')}`
					: !matches.length
						? 'No matches'
						: prices.length < MIN_RANGE
							? 'Too few matches'
							: !check.asOf
								? 'Age unknown'
								: ''
	const quartile = (p: number) => prices[Math.round((prices.length - 1) * p)]
	return { stats, matches, range: reason ? null : ([quartile(0.25), quartile(0.75)] as const), reason, invalid }
}

/** How old a snapshot is, in whole minutes, hours or days. Null for a date that cannot be read. */
export function age(iso: string) {
	const minutes = Math.max(0, (Date.now() - Date.parse(iso)) / 60_000)
	if (Number.isNaN(minutes)) return null
	const [value, unit] =
		minutes < 120 ? [minutes, 'minute'] : minutes < 2880 ? [minutes / 60, 'hour'] : [minutes / 1440, 'day']
	const whole = Math.floor(value)
	return `${whole} ${unit}${whole === 1 ? '' : 's'}`
}

// The in-game card has room for short column heads only.
const head = (stat: Stat) =>
	stat.key === TOTAL_RES
		? 'Ele res'
		: stat.label
				.replace(/^maximum /i, '')
				.replace(/ rating$/i, '')
				.slice(0, 14)

/**
 * The in-game card of a check without an error: StashSage's estimate, or else the asks of the similar items, then
 * your item and the five nearest listings under the two suggested stats. The hosted API sends three similar items,
 * too few for a filtered range.
 */
export function card(check: Check) {
	const stats = statsFor(check)
	const columns = Object.keys(defaults(check))
		.slice(0, 2)
		.flatMap(key => stats.filter(stat => stat.key === key))
	const cells = (entry: Parameters<Stat['read']>[0]) =>
		columns.map(stat => {
			const value = stat.read(entry)
			return value === undefined ? '—' : `${Number(value.toFixed(1))}${stat.unit}`
		})
	const prices = check.listings.flatMap(listing => (listing.price === null ? [] : [listing.price]))
	const [low, high] = [Math.min(...prices), Math.max(...prices)]
	const asks = prices.length ? (low === high ? ask(low) : span([low, high])) : 'No prices'
	return {
		price: check.estimate ? `~${ask(check.estimate)}` : asks,
		source: check.estimate
			? 'StashSage estimate'
			: prices.length
				? `Asks of ${prices.length} similar item${prices.length === 1 ? '' : 's'}`
				: '',
		age: check.asOf && age(check.asOf),
		columns: columns.map(head),
		own: cells(check.item),
		rows: check.listings.slice(0, 5).map(listing => ({
			name: listing.name,
			values: cells(listing),
			ask: listing.price === null ? '—' : ask(listing.price)
		}))
	}
}

const ARMOUR = /^(Body Armours|Helmets|Gloves|Boots|Shields|Bucklers|Foci)$/
const WEAPON = /(Maces|Bows|Crossbows|Quarterstaves|Spears|Swords|Axes|Daggers|Claws|Flails|Wands|Staves|Sceptres)$/

/**
 * Trade stat IDs for an item's modifiers, from the explicit entries of the trade site's own stat list. The site lists
 * the defences of armour pieces, and the accuracy and attack speed of weapons, a second time as (Local).
 */
export function tradeIds(entries: { id: string; text: string }[], itemClass: string) {
	const ids = new Map<string, string>()
	for (const entry of entries) if (!ids.has(normal(entry.text))) ids.set(normal(entry.text), entry.id)
	return (key: string) => {
		const local = /armour|evasion|energy shield|block chance/.test(key)
			? ARMOUR.test(itemClass)
			: /accuracy|attack speed/.test(key) && WEAPON.test(itemClass)
		return TRADE_STATS[key] ?? (local ? ids.get(`${key} (local)`) : undefined) ?? ids.get(key)
	}
}

/**
 * The official trade search for the active bounds, or no URL without a known league. Bounds without a trade stat ID
 * need manual entry. The Price page knows a few IDs. The helper passes the IDs of the trade site's own list.
 */
export function tradeLink(check: Check, filters: Filters, id?: (key: string) => string | undefined) {
	return equipmentSearch(check.league, check.item.base, statsFor(check), filters, {}, id)
}

export const tradeUrl = (league: string, query: object) =>
	league
		? `https://www.pathofexile.com/trade2/search/poe2/${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify(query))}`
		: null

/**
 * Listing status IDs of the trade site: instant buyout, instant buyout and in person, in person (online), any. From
 * LISTED_STATUS_OPTIONS in PoB2's CompareBuySimilar.lua.
 */
/** Trade listing statuses, as PoB2's CompareBuySimilar names them. New searches default to available. */
export const statuses = ['securable', 'available', 'online', 'any'] as const
export type Where = { category?: string; level?: number; status?: (typeof statuses)[number]; name?: string }

/** The official trade search for a unique item, cheapest first. */
export const uniqueSearch = (league: string, name: string, base: string) =>
	tradeUrl(league, { query: { status: { option: 'online' }, name, type: base }, sort: { price: 'asc' } })

/**
 * A trade search for buying an item with rolls like these, cheapest first. It bounds total elemental resistance and
 * every other stat the trade site can filter at 90% of the roll. Single resistances stay off: the total covers them.
 * A name searches for that unique. `stats` holds the bounds by trade stat ID.
 */
export function shoppingSearch(league: string, base: string | undefined, mods: Mod[], where: Where) {
	const item = { mods }
	const fields = statsFor({ item, listings: [] }).filter(
		stat =>
			TRADE_STATS[stat.key] &&
			(stat.key === TOTAL_RES || !stat.key.endsWith(' resistance')) &&
			(stat.read(item) ?? 0) > 0
	)
	const filters = Object.fromEntries(
		fields.map(stat => [stat.key, { on: true, min: Math.ceil((stat.read(item) ?? 0) * 0.9) }])
	)
	return {
		url: equipmentSearch(league, base, fields, filters, where).url,
		look_for: fields.map(stat => `${stat.label} ≥ ${filters[stat.key].min}${stat.unit}`),
		stats: Object.fromEntries(
			fields.map(stat => [TRADE_STATS[stat.key], { min: filters[stat.key].min, label: stat.label }])
		)
	}
}

export function equipmentSearch(
	league: string,
	base: string | undefined,
	fields: Pick<Stat, 'key' | 'label'>[],
	filters: Filters,
	where: Where = {},
	id: (key: string) => string | undefined = key => TRADE_STATS[key]
) {
	const manual: string[] = []
	const stats: { id: string; value: { min?: number; max?: number } }[] = []
	let pdps: { min?: number; max?: number } | undefined
	for (const stat of fields) {
		const { on, min, max } = filters[stat.key] ?? { on: false }
		if (!on || (min === undefined && max === undefined)) continue
		const value = { min, max }
		const found = id(stat.key)
		if (stat.key === PDPS) pdps = value
		else if (found) stats.push({ id: found, value })
		else
			manual.push(
				`${stat.label} ${[min !== undefined && `≥ ${min}`, max !== undefined && `≤ ${max}`].filter(Boolean).join(' ')}`
			)
	}
	const query = {
		query: {
			status: { option: where.status ?? 'online' },
			...(where.name && { name: where.name }),
			type: base,
			stats: [{ type: 'and', filters: stats }],
			filters: {
				type_filters: {
					filters: {
						rarity: { option: where.name ? 'unique' : 'nonunique' },
						...(where.category && { category: { option: where.category } })
					}
				},
				...(pdps && { equipment_filters: { filters: { pdps } } }),
				...(where.level && { req_filters: { filters: { lvl: { max: where.level } } } })
			}
		},
		sort: { price: 'asc' }
	}
	return { url: tradeUrl(league, query), manual }
}
