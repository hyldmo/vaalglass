// F7 on a rare item prices it from the trade site's cheapest listings that are at least as good, which the helper looks
// up. When none is listed, or the lookup must wait, the price comes from StashSage's dated comparisons: its models on the
// player's PC (helper/stashsage.ts), or its hosted API for MCP clients and helpers without them (stashsage.ts).
// The helper and the Price page filter the saved listings locally, so editing filters sends no requests.
/**
 * A modifier: its text with # for each number, its value and the text as shown. `fixed` is the part of the value that
 * an implicit, a rune or an enchant gives. It comes with the base or a socket, and explicit trade stats leave it out.
 */
export type Mod = { pattern: string; value: number; display: string; fixed?: number }
/**
 * The figures of an item that the trade site filters as equipment: physical and elemental damage per second of a
 * weapon, and the armour, evasion and energy shield of an armour piece.
 */
type Figures = { pdps?: number; edps?: number; ar?: number; ev?: number; es?: number }
export type Item = Figures & { itemClass: string; name: string; base: string; mods: Mod[] }
/**
 * A saved listing, nearest or cheapest first. The price is in exalted orbs, or null when it is missing or unusable.
 * Mods and figures are undefined when the source did not send them, so they stay unknown instead of counting as zero.
 */
export type Listing = Figures & { name: string; base?: string; category?: string; price: number | null; mods?: Mod[] }
export type Check = {
	/** The trade league name, or empty when no supported league was found. */
	league: string
	item: Item
	/** When the market data was assembled, or null when StashSage did not say. */
	asOf: string | null
	/** StashSage's own model value in exalted orbs, the Discord bot's first prediction. */
	estimate?: number
	/**
	 * How many items the trade site lists that are at least as good, when the helper looked. Above zero, the listings
	 * are the cheapest of them. Otherwise they are StashSage's similar items.
	 */
	total?: number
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
	read: (entry: Figures & { mods?: Mod[] }) => number | undefined
}
export type Filter = { on: boolean; min?: number; max?: number }
export type Filters = Record<string, Filter>

/** StashSage writes `# to maximum life` where the game writes `+84 to maximum Life`. Both give the same key. */
export const normal = (pattern: string) => pattern.toLowerCase().replace(/^\+/, '')
const LIFE = '# to maximum life'
const TOTAL_RES = 'total-res'
const FIGURES = {
	pdps: 'Physical DPS',
	edps: 'Elemental DPS',
	ar: 'Armour',
	ev: 'Evasion',
	es: 'Energy Shield'
} as const
const figures = Object.keys(FIGURES) as (keyof typeof FIGURES)[]
// Rolls that a weapon's damage per second or an armour piece's defences already hold, so a search bounds those figures.
const DAMAGE = /^(#% increased physical damage|adds # to # \w+ damage|#% increased attack speed)$/
const DEFENCE =
	/^(# to (armour|evasion rating|maximum energy shield)|#% increased (armour|evasion|energy shield)( rating)?(,? (and )?(armour|evasion|energy shield))*)$/
// Trade categories of the item classes whose base only sets those figures. Other classes keep their exact base.
const CATEGORY: Record<string, string> = {
	'Body Armours': 'armour.chest',
	Helmets: 'armour.helmet',
	Gloves: 'armour.gloves',
	Boots: 'armour.boots',
	Shields: 'armour.shield',
	Bucklers: 'armour.buckler',
	Foci: 'armour.focus',
	'One Hand Maces': 'weapon.onemace',
	'Two Hand Maces': 'weapon.twomace',
	'One Hand Swords': 'weapon.onesword',
	'Two Hand Swords': 'weapon.twosword',
	'One Hand Axes': 'weapon.oneaxe',
	'Two Hand Axes': 'weapon.twoaxe',
	Quarterstaves: 'weapon.warstaff',
	Spears: 'weapon.spear',
	Daggers: 'weapon.dagger',
	Claws: 'weapon.claw',
	Flails: 'weapon.flail',
	Talismans: 'weapon.talisman',
	Bows: 'weapon.bow',
	Crossbows: 'weapon.crossbow'
}
// Fewer listings than this give individual asks and no range, so one odd listing cannot set a price.
const MIN_RANGE = 4
// Rolls that StashSage's published modifier weights rank far below an average roll in every item class.
const FILLER = /attribute requirements|light radius|regeneration|reduced .+ on you|recouped|leech|per enemy/i
// Added elemental damage. One far below another is a low tier, and its bound would empty a search.
const ADDS = /^adds # to # (fire|cold|lightning) damage/i
const TRADE_STATS: Record<string, string> = {
	[TOTAL_RES]: 'pseudo.pseudo_total_elemental_resistance',
	[LIFE]: 'explicit.stat_3299347043',
	'adds # to # physical damage to attacks': 'explicit.stat_3032590688',
	'adds # to # fire damage to attacks': 'explicit.stat_1573130764',
	'adds # to # cold damage to attacks': 'explicit.stat_4067062424',
	'adds # to # lightning damage to attacks': 'explicit.stat_1754445556',
	'adds # to # chaos damage to attacks': 'explicit.stat_674553446',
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
		const fixed = (seen?.fixed ?? 0) + (mod.fixed ?? 0)
		found.set(
			normal(mod.pattern),
			seen ? { ...seen, value: seen.value + mod.value, ...(fixed > 0 && { fixed }) } : mod
		)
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
				const value = values.reduce((sum, value) => sum + value, 0) / values.length
				return {
					pattern: display.replace(/\d+(?:\.\d+)?/g, '#'),
					value,
					display,
					...(/ \((implicit|rune|enchant)\)$/.test(line) && { fixed: value })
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
		// The game adds this warning above the name when the character cannot equip the item.
		.replace(/^You cannot use this item.*\n(-{8,}\n)?/m, '')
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
	const figure = (name: string) => Number(new RegExp(`^${name}: (\\d+)`, 'm').exec(text)?.[1]) || undefined
	const speed = Number(/^Attacks per Second: ([\d.]+)/m.exec(text)?.[1])
	/** The average hit of these damage types times the attack rate. */
	const dps = (...types: string[]) => {
		const hit = types.reduce((sum, type) => {
			const range = new RegExp(`^${type} Damage: (\\d+)-(\\d+)`, 'm').exec(text)
			return sum + (range ? (Number(range[1]) + Number(range[2])) / 2 : 0)
		}, 0)
		return hit && speed ? Math.round(hit * speed * 10) / 10 : undefined
	}
	return {
		itemClass,
		name,
		base,
		pdps: dps('Physical'),
		edps: dps('Fire', 'Cold', 'Lightning'),
		ar: figure('Armour'),
		ev: figure('Evasion Rating'),
		es: figure('Energy Shield'),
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
export function statsFor(check: { item: Figures & { mods: Mod[] }; listings: Pick<Listing, 'mods'>[] }): Stat[] {
	const stats: Stat[] = []
	for (const key of figures)
		if (check.item[key]) stats.push({ key, label: FIGURES[key], unit: '', read: entry => entry[key] })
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
 * The stats that a search for an item with these rolls carries, in the item's order: every roll, with fire, cold and
 * lightning resistance as one total. Filler rolls, low added elemental damage and rolls that only the base or a socket
 * gives are left out.
 */
function wanted(mods: Mod[]) {
	const adds = mods.filter(mod => ADDS.test(mod.pattern)).map(mod => mod.value)
	// shortcut: finds a low tier only beside a stronger roll of its kind. Use the catalog's tiers to judge every roll.
	const low = (mod: Mod) => ADDS.test(mod.pattern) && mod.value * 3 < Math.max(...adds)
	return mods.flatMap(mod =>
		resistance(mod.pattern, 1) > 0
			? [TOTAL_RES]
			: FILLER.test(mod.pattern) || (mod.fixed ?? 0) >= mod.value || low(mod)
				? []
				: [normal(mod.pattern)]
	)
}

/** A share of a roll as a minimum, rounded up and never above the roll, so +2 to skill levels stays at 2. */
const bound = (value: number, percent: number) => Math.min(value, Math.ceil((value * percent) / 100))

/**
 * The suggested filters: a weapon's damage per second, then the stats that a search for the item carries, then the
 * defences of an armour piece, so a hybrid base finds hybrid bases. Rolls that the damage per second or the defences
 * already hold stay off. Each filter starts at 95% of the item's own value. Every other stat starts off.
 */
export function defaults(check: Pick<Check, 'item' | 'listings'>): Filters {
	const { item } = check
	const stats = statsFor(check)
	const own = (key: string) => stats.find(stat => stat.key === key)?.read(item) ?? 0
	const held = (key: string) =>
		((item.pdps || item.edps) && DAMAGE.test(key)) || ((item.ar || item.ev || item.es) && DEFENCE.test(key))
	const shown = figures.filter(key => item[key])
	// The damage figures lead and the defences close, so the first two filters are the telling ones on the card.
	const keys = [
		...shown.filter(key => key.endsWith('dps')),
		...wanted(item.mods).filter(key => !held(key)),
		...shown.filter(key => !key.endsWith('dps'))
	]
	return Object.fromEntries(keys.map(key => [key, { on: true, min: bound(own(key), 95) }]))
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

// The in-game card has room for short names only, and for less in a column head.
const brief = (stat: Stat) =>
	stat.key === TOTAL_RES
		? 'Ele res'
		: stat.label
				.replace(/^adds # to # (\w+) damage.*/i, '$1')
				.replace(/^(Phys|Ele)\w+ DPS$/, '$1 DPS')
				.replace(/^(maximum|increased|level of all) /i, '')
				.replace(/ rating$/i, '')
				.replace(/ damage$/i, ' dmg')
				.replace(/ resistance$/i, ' res')
				.replace(/^./, letter => letter.toUpperCase())
const head = (stat: Stat) => brief(stat).slice(0, 14)

/**
 * The in-game card of a check without an error. With live listings it leads with their lowest ask, because each of
 * them is at least as good as the item, and says how many there are. Otherwise it leads with StashSage's estimate, or
 * else with the asks of its similar items. Below stand your item and the first five listings under the first two
 * suggested stats, so an odd lowest ask shows beside the next ones. Last come the filters of the trade search, which
 * the player turns on and off on the card.
 */
export function card(check: Check, filters = defaults(check)) {
	const stats = statsFor(check)
	const suggested = Object.keys(defaults(check))
		.slice(0, 2)
		.flatMap(key => stats.filter(stat => stat.key === key))
	// Heads of more than 16 letters leave too little room for the item names, so the second column goes.
	const columns = suggested.map(head).join('').length > 16 ? suggested.slice(0, 1) : suggested
	const cells = (entry: Parameters<Stat['read']>[0]) =>
		columns.map(stat => {
			const value = stat.read(entry)
			return value === undefined ? '—' : `${Number(value.toFixed(1))}${stat.unit}`
		})
	const prices = check.listings
		.flatMap(listing => (listing.price === null ? [] : [listing.price]))
		.sort((a, b) => a - b)
	const [low, high] = [prices[0], prices[prices.length - 1]]
	const asks = prices.length ? (low === high ? ask(low) : span([low, high])) : 'No prices'
	const live = check.total ? low : undefined
	const snapshot = check.asOf && age(check.asOf)
	return {
		price: live !== undefined ? `~${ask(live)}` : check.estimate ? `~${ask(check.estimate)}` : asks,
		source: check.total
			? `${check.total} as good or better`
			: check.estimate
				? 'StashSage estimate'
				: prices.length
					? `Asks of ${prices.length} similar item${prices.length === 1 ? '' : 's'}`
					: '',
		note: check.total
			? 'Live trade'
			: check.total === 0
				? 'None as good listed'
				: snapshot
					? `Snapshot ${snapshot} old`
					: '',
		columns: columns.map(head),
		own: cells(check.item),
		rows: check.listings.slice(0, 5).map(listing => ({
			name: listing.name,
			values: cells(listing),
			ask: listing.price === null ? '—' : ask(listing.price)
		})),
		filters: Object.entries(filters).flatMap(([key, { on, min }]) => {
			const stat = stats.find(stat => stat.key === key)
			return stat && min !== undefined ? [{ key, on, label: brief(stat), value: `${min}${stat.unit}` }] : []
		})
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
 * need manual entry. The Price page knows a few IDs. The helper passes the IDs of the trade site's own list. Those IDs
 * test explicit rolls, so a bound loses the part that the base or a socket gives, and a roll without an explicit part
 * needs manual entry.
 */
export function tradeLink(
	check: Pick<Check, 'league' | 'item' | 'listings'>,
	filters: Filters,
	id: (key: string) => string | undefined = key => TRADE_STATS[key]
) {
	const { item } = check
	const own = new Map(item.mods.map(mod => [normal(mod.pattern), mod]))
	const part = (key: string) => own.get(key)?.fixed ?? 0
	const whole = (key: string) => part(key) > 0 && part(key) >= (own.get(key)?.value ?? 0)
	const explicit = Object.fromEntries(
		Object.entries(filters).map(([key, { on, min, max }]) => {
			const off = whole(key) ? 0 : part(key)
			return [key, { on, min: min === undefined ? min : min - off, max: max === undefined ? max : max - off }]
		})
	)
	// A weapon or an armour piece on another base is as good when its figures are, so the search covers the category.
	const category = item.pdps || item.edps || item.ar || item.ev || item.es ? CATEGORY[item.itemClass] : undefined
	return equipmentSearch(
		check.league,
		category ? undefined : item.base,
		statsFor(check),
		explicit,
		{ category },
		key => (whole(key) ? undefined : id(key))
	)
}

/** The filters that a trade search can carry: the equipment figures, and each stat with a trade stat ID. */
export const carried = (filters: Filters, id: (key: string) => string | undefined): Filters =>
	Object.fromEntries(Object.entries(filters).filter(([key]) => key in FIGURES || id(key)))

/** What the helper found on the trade site: how many items are at least as good, and the cheapest of them. */
export type Live = { league: string; total: number; listings: Listing[] }
/** A listing as the trade site sends it. Only these fields are read, so the seller stays on the trade site. */
export type Offer = {
	listing: { price?: { amount: number; currency: string } }
	item: { name?: string; baseType?: string; extended?: Figures } & Record<string, unknown>
}

/**
 * A trade site listing as a saved listing of this item class. Its ask turns into exalted orbs at these rates, and
 * stays unknown in a currency without a rate.
 */
export function offer({ listing, item }: Offer, rates: Record<string, number | undefined>, itemClass: string): Listing {
	const rate = listing.price && rates[listing.price.currency]
	// The site sends each modifier list, such as explicitMods, with game markup: [Attack|Attacks] reads Attacks.
	const lines = Object.entries(item).flatMap(([key, mods]) =>
		key.endsWith('Mods') && Array.isArray(mods)
			? mods.flatMap(mod => {
					const text = typeof mod === 'string' ? mod : mod?.description
					return typeof text === 'string' ? text.replace(/\[(?:[^\]|]*\|)?([^\]]*)\]/g, '$1').split('\n') : []
				})
			: []
	)
	const { pdps, edps, ar, ev, es } = item.extended ?? {}
	return {
		name: [item.name, item.baseType].filter(Boolean).join(' '),
		base: item.baseType,
		category: itemClass,
		price: listing.price && rate ? listing.price.amount * rate : null,
		pdps,
		edps,
		ar,
		ev,
		es,
		mods: rolls(lines)
	}
}

export const tradeUrl = (league: string, query: object) =>
	league
		? `https://www.pathofexile.com/trade2/search/poe2/${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify(query))}`
		: null

/**
 * Listing status IDs of the trade site: instant buyout, instant buyout and in person, in person (online), any. From
 * LISTED_STATUS_OPTIONS in PoB2's CompareBuySimilar.lua.
 */
export const statuses = ['securable', 'available', 'online', 'any'] as const
export type Where = { category?: string; level?: number; status?: (typeof statuses)[number]; name?: string }

/** The official trade search for a unique item, cheapest first. */
export const uniqueSearch = (league: string, name: string, base: string) =>
	tradeUrl(league, { query: { status: { option: 'online' }, name, type: base }, sort: { price: 'asc' } })

/**
 * A trade search for buying an item with rolls like these, cheapest first. It bounds the stats that a search for the
 * item carries at 90% of the roll, where this server knows the trade stat ID. A name searches for that unique. `stats`
 * holds the bounds by trade stat ID.
 */
export function shoppingSearch(league: string, base: string | undefined, mods: Mod[], where: Where) {
	const item = { mods }
	const keys = wanted(mods)
	const fields = statsFor({ item, listings: [] }).filter(stat => TRADE_STATS[stat.key] && keys.includes(stat.key))
	const filters = Object.fromEntries(
		fields.map(stat => [stat.key, { on: true, min: bound(stat.read(item) ?? 0, 90) }])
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
	const equipment: Record<string, { min?: number; max?: number }> = {}
	for (const stat of fields) {
		const { on, min, max } = filters[stat.key] ?? { on: false }
		if (!on || (min === undefined && max === undefined)) continue
		const value = { min, max }
		const found = id(stat.key)
		if (stat.key in FIGURES) equipment[stat.key] = value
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
				...(Object.keys(equipment).length > 0 && { equipment_filters: { filters: equipment } }),
				...(where.level && { req_filters: { filters: { lvl: { max: where.level } } } })
			}
		},
		sort: { price: 'asc' }
	}
	return { url: tradeUrl(league, query), manual, query }
}
