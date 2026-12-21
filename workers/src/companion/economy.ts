import { z } from 'zod'
import type { NormalizedBuild } from '../build'
import type { categories, currencies } from './market'
import { buildRolls, shoppingSearch, type Where } from './price'

const api = 'https://poe.ninja/poe2/api'
const userAgent = 'Vaalglass/1.0 (contact: https://github.com/hyldmo/vaalglass/issues)'
const source = 'poe.ninja PoE 2 economy'

type Category = (typeof categories)[number]
type Currency = (typeof currencies)[number]
type BuildParts = Pick<NormalizedBuild, 'items' | 'skills'>
// Exchange goods that sit inside equipment or support slots.
const buildCategories: Category[] = ['Runes', 'SoulCores', 'Idols', 'LineageSupportGems']

const indexSchema = z.array(z.object({ id: z.string(), name: z.string() }))
const trend = z.object({ totalChange: z.number().nullish(), data: z.array(z.number().nullable()) }).nullish()
const itemSchema = z.object({ id: z.string(), name: z.string(), category: z.string(), detailsId: z.string() })
const coreSchema = z.object({ primary: z.string(), rates: z.record(z.string(), z.number()) })
const overviewSchema = z.object({
	core: coreSchema,
	items: z.array(itemSchema),
	lines: z.array(
		z.object({
			id: z.string(),
			primaryValue: z.number(),
			volumePrimaryValue: z.number().nullish(),
			sparkline: trend
		})
	)
})
const stashSchema = z.object({
	core: coreSchema,
	lines: z.array(
		z.object({
			detailsId: z.string(),
			name: z.string(),
			baseType: z.string().nullish(),
			variant: z.string().nullish(),
			primaryValue: z.number(),
			listingCount: z.number(),
			corrupted: z.boolean().default(false),
			sparkLine: trend
		})
	)
})

const round = (value: number) => Number(value.toPrecision(4))

/** Fetches poe.ninja JSON and follows its Cache-Control, ETag and stale-if-error headers. */
async function getJson<T extends z.ZodType>(path: string, schema: T) {
	const url = path.startsWith('https://web.poecdn.com/') ? path : `${api}/${path}`
	const { default: cache } = caches as CacheStorage & { readonly default: Cache }
	const stored = await cache.match(url)
	const header = (name: string) => stored?.headers.get(name) ?? ''
	const parse = (body: string) => schema.parse(JSON.parse(body)) as z.infer<T>
	if (stored && Date.now() < Number(header('x-fresh-until'))) {
		return { data: parse(await stored.text()), observed_at: header('x-observed-at'), stale: false }
	}
	const etag = header('x-etag')
	const response = await fetch(url, {
		headers: { 'User-Agent': userAgent, Accept: 'application/json', ...(etag ? { 'If-None-Match': etag } : {}) },
		signal: AbortSignal.timeout(15_000)
	}).catch(() => null)
	let body: string
	if (stored && response?.status === 304) body = await stored.text()
	else if (response?.ok) body = await response.text()
	else {
		await response?.body?.cancel()
		if (stored && (!response || response.status >= 500) && Date.now() < Number(header('x-stale-until'))) {
			return { data: parse(await stored.text()), observed_at: header('x-observed-at'), stale: true }
		}
		throw new Error(response ? `Market source returned HTTP ${response.status}.` : 'Market source did not respond.')
	}
	const data = parse(body)
	const revalidated = response.status === 304
	const control = (response.headers.get('Cache-Control') ?? (revalidated ? header('x-control') : '')).toLowerCase()
	const seconds = (directive: string) => Number(new RegExp(`${directive}=(\\d+)`).exec(control)?.[1] ?? 0)
	const now = Date.now()
	const observed_at = new Date(now).toISOString()
	const freshFor = /no-cache/.test(control)
		? 0
		: Math.max(
				0,
				(control.includes('s-maxage=') ? seconds('s-maxage') : seconds('max-age')) -
					Number(response.headers.get('Age') ?? 0)
			)
	if (!/no-store|private/.test(control)) {
		const headers = {
			'Cache-Control': 'public, max-age=86400',
			'x-control': control,
			'x-etag': response.headers.get('ETag') ?? (revalidated ? etag : ''),
			'x-fresh-until': String(now + freshFor * 1000),
			'x-stale-until': String(
				now + (freshFor + (/must-revalidate|no-cache/.test(control) ? 0 : seconds('stale-if-error'))) * 1000
			),
			'x-observed-at': observed_at
		}
		await cache.put(url, new Response(body, { headers })).catch(() => undefined)
	}
	return { data, observed_at, stale: false }
}

export async function leagues() {
	const { data, observed_at } = await getJson('economy/leagues', indexSchema)
	return { source, observed_at, leagues: data.map(({ id, name }, index) => ({ id, name, default: index === 0 })) }
}

async function resolveLeague(name?: string) {
	const { leagues: list } = await leagues()
	const league = name
		? list.find(entry => entry.id === name || entry.name.toLowerCase() === name.toLowerCase())
		: list[0]
	if (!league) throw new Error('Unknown league. Choose an active economy league.')
	return league.id
}

/** Units of the chosen currency per unit of the league's primary currency. */
function rate(core: z.infer<typeof coreSchema>, currency: Currency) {
	const value = core.primary === currency ? 1 : core.rates[currency]
	if (!(value > 0)) throw new Error(`${currency} is not quoted in this league.`)
	return value
}

const modifiers = z.array(z.object({ text: z.string(), optional: z.boolean().optional() })).nullish()
const equipmentSchema = stashSchema.extend({
	lines: z.array(
		stashSchema.shape.lines.element.extend({
			implicitModifiers: modifiers,
			explicitModifiers: modifiers,
			grantedSkillModifiers: modifiers,
			requirementModifiers: modifiers,
			propertyModifiers: modifiers
		})
	)
})

// poe.ninja uses [keyword|display text] and ranges rather than individual rolls.
// A modifier can span several lines, and PoB reads each line as its own modifier.
function modelLines({ text }: { text: string }) {
	return text
		.replace(/\[([^\]]+)\]/g, (_, label: string) => label.split('|').at(-1)!)
		.split(/\r?\n/)
		.map(line =>
			line
				.replace(/\s+/g, ' ')
				.trim()
				.replace(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, (_, min: string, max: string) => {
					const digits = Math.max(...[min, max].map(value => value.split('.')[1]?.length ?? 0))
					return ((Number(min) + Number(max)) / 2).toFixed(digits)
				})
		)
		.filter(Boolean)
}

function modelItem(item: z.infer<typeof equipmentSchema>['lines'][number], factor: number) {
	if (
		!item.baseType ||
		item.corrupted ||
		item.primaryValue <= 0 ||
		item.listingCount <= 0 ||
		/[\r\n]/.test(item.name + item.baseType)
	)
		return []
	const implicit = item.implicitModifiers ?? []
	const explicit = item.explicitModifiers ?? []
	const skills = item.grantedSkillModifiers ?? []
	const mods = [...implicit, ...explicit, ...skills]
	// Optional lines may describe mutually exclusive versions of the same unique.
	if (!mods.length || mods.some(m => m.optional)) return []
	const requirements = item.requirementModifiers?.flatMap(modelLines) ?? []
	const level = requirements.find(s => s.startsWith('Level: '))?.slice(7)
	const attributes = requirements
		.filter(s => /^(Str|Int|Dex): \d+$/.test(s))
		.map(s => s.replace(/^(\w+): (\d+)$/, '$2 $1'))
	const defences =
		item.propertyModifiers
			?.flatMap(modelLines)
			.filter(s => /^(Armour|Evasion Rating|Energy Shield|Runic Ward): /.test(s)) ?? []
	const grants = skills.flatMap(modelLines).map(line => `Grants Skill: ${line}`)
	const implicits = [...grants, ...implicit.flatMap(modelLines)]
	const text = [
		'Rarity: UNIQUE',
		item.name,
		item.baseType,
		'Quality: 0',
		...(level ? [[`Requires Level ${level}`, ...attributes].join(', ')] : []),
		...defences,
		`Implicits: ${implicits.length}`,
		...implicits,
		...explicit.flatMap(modelLines)
	].join('\n')
	return [
		{
			name: item.name,
			base: item.baseType,
			variant: item.variant,
			price: item.primaryValue * factor,
			count: item.listingCount,
			text
		}
	]
}

export async function upgradePrices(leagueName: string | undefined, currency: Currency) {
	const league = await resolveLeague(leagueName)
	const query = `?league=${encodeURIComponent(league)}&type=`
	const groups = ['UniqueWeapons', 'UniqueArmours', 'UniqueAccessories', 'UniqueFlasks', 'UniqueCharms']
	const [exchange, ...gear] = await Promise.all([
		getJson(`economy/exchange/current/overview${query}Currency`, z.object({ core: coreSchema })),
		...groups.map(group => getJson(`economy/stash/current/item/overview${query}${group}`, equipmentSchema))
	] as const)
	// Category snapshots update independently. Use one exchange rate for the entire budget.
	const factor = rate(exchange.data.core, currency)
	const items = gear.flatMap(({ data }) => {
		if (data.core.primary !== exchange.data.core.primary)
			throw new Error('Market prices use different base currencies. Refresh the market.')
		return data.lines.flatMap(item => modelItem(item, factor))
	})
	const all = [exchange, ...gear]
	return {
		league,
		currency,
		source,
		observed_at: all.map(r => r.observed_at).sort()[0],
		stale: all.some(r => r.stale),
		items
	}
}

async function pricesFor(league: string, category: Category, currency: Currency) {
	const isStash = category.startsWith('Unique') || category === 'PrecursorTablets'
	const suffix = `?league=${encodeURIComponent(league)}&type=${category}`
	if (isStash) {
		const { data, observed_at, stale } = await getJson(`economy/stash/current/item/overview${suffix}`, stashSchema)
		const factor = rate(data.core, currency)
		return {
			observed_at,
			stale,
			prices: data.lines.map(line => ({
				id: line.detailsId,
				name: line.name,
				category,
				value: round(line.primaryValue * factor),
				volume: null,
				variant: line.variant ?? null,
				base: line.baseType ?? null,
				corrupted: line.corrupted,
				listing_count: line.listingCount,
				change_7d_percent: line.sparkLine?.totalChange ?? null,
				trend_7d: line.sparkLine?.data ?? []
			}))
		}
	}
	const { data, observed_at, stale } = await getJson(`economy/exchange/current/overview${suffix}`, overviewSchema)
	const factor = rate(data.core, currency)
	const lines = new Map(data.lines.map(line => [line.id, line]))
	return {
		observed_at,
		stale,
		prices: data.items.flatMap(item => {
			const line = lines.get(item.id)
			return line
				? [
						{
							id: item.detailsId,
							name: item.name,
							category,
							value: round(line.primaryValue * factor),
							volume: line.volumePrimaryValue ?? null,
							variant: null,
							base: null,
							corrupted: false,
							listing_count: null,
							change_7d_percent: line.sparkline?.totalChange ?? null,
							trend_7d: line.sparkline?.data ?? []
						}
					]
				: []
		})
	}
}

export async function marketPrices(leagueName: string | undefined, category: Category, currency: Currency) {
	const league = await resolveLeague(leagueName)
	const { prices, ...rest } = await pricesFor(league, category, currency)
	prices.sort((a, b) => b.value - a.value)
	return { league, category, currency, source, ...rest, prices }
}

export async function priceHistory(
	leagueName: string | undefined,
	category: Category,
	item: string,
	currency: Currency = 'exalted'
) {
	const { prices, ...context } = await marketPrices(leagueName, category, currency)
	const matches = prices.filter(p => p.id === item || p.name.toLowerCase() === item.toLowerCase())
	if (matches.length !== 1) throw new Error('Select one priced item by its variant ID.')
	return { ...context, item: matches[0] }
}

const volumes = z.record(z.string(), z.number())
const digest = z.object({
	next_change_id: z.number(),
	markets: z.array(
		z.object({
			league: z.string(),
			market_pair: z.tuple([z.string(), z.string()]),
			volume_traded: volumes,
			lowest_ratio: volumes,
			highest_ratio: volumes
		})
	)
})
export async function exchangeHour(league: string, hour: number) {
	if (hour % 3600 !== 0 || hour + 3600 > Date.now() / 1000) throw new Error('Choose a completed UTC hour.')
	const source = `https://web.poecdn.com/api/currency-exchange/poe2/${hour}`
	const { data, observed_at, stale } = await getJson(source, digest)
	return {
		source,
		league,
		observed_at,
		stale,
		hour,
		next: data.next_change_id,
		markets: data.markets.filter(m => m.league === league && m.market_pair.some(id => m.volume_traded[id] > 0))
	}
}

function uniqueCategory(slot: string): Category {
	if (/weapon/i.test(slot)) return 'UniqueWeapons'
	if (/ring|amulet|belt/i.test(slot)) return 'UniqueAccessories'
	if (/flask/i.test(slot)) return 'UniqueFlasks'
	if (/charm/i.test(slot)) return 'UniqueCharms'
	if (/jewel|socket/i.test(slot)) return 'UniqueJewels'
	return 'UniqueArmours'
}

type Quotes = (
	league: string,
	category: Category,
	currency: Currency
) => Promise<Pick<Awaited<ReturnType<typeof marketPrices>>, 'prices' | 'observed_at' | 'stale'>>
/** Trade prices that Vaalglass Helper players share, in exalted orbs. Null means no priced listings. */
type GemQuotes = (league: string, names: string[]) => Promise<Record<string, number | null>>
/** `classes` gives the item class of a base name, such as One Hand Sword for Hungering Longsword. */
type Sources = { quotes?: Quotes; gems?: GemQuotes; classes?: Map<string, string> }

async function gemTable(league: string, currency: Currency, builds: BuildParts[], quotes: Quotes, gems?: GemQuotes) {
	const table = new Map<string, { category: 'SharedTrade'; value: number }>()
	const names = [...new Set(builds.flatMap(b => b.skills.flatMap(skill => [skill.name, ...skill.supports])))]
	if (!(gems && names.length)) return table
	const priced = Object.entries(await gems(league, names)).flatMap(([name, value]) =>
		value === null ? [] : [[name, value] as const]
	)
	if (!priced.length) return table
	const exalted =
		currency === 'exalted'
			? 1
			: (await quotes(league, 'Currency', currency)).prices.find(price => price.name === 'Exalted Orb')?.value
	if (exalted)
		for (const [name, value] of priced) table.set(name, { category: 'SharedTrade', value: value * exalted })
	return table
}

async function priceTable(
	league: string,
	currency: Currency,
	builds: BuildParts[],
	{ quotes = pricesFor, gems }: Sources
) {
	const required = new Set(buildCategories)
	for (const item of builds.flatMap(b => b.items))
		if (item.rarity === 'UNIQUE') required.add(uniqueCategory(item.slot))
	const [results, gemPrices] = await Promise.all([
		Promise.all(Array.from(required, category => quotes(league, category, currency))),
		gemTable(league, currency, builds, quotes, gems)
	])
	const table = new Map<string, { name: string; category: Category; value: number }>()
	const uniques = []
	for (const result of results)
		for (const price of result.prices) {
			if (price.listing_count !== null) uniques.push(price)
			else table.set(price.name, price)
		}
	return {
		table,
		uniques,
		gems: gemPrices,
		observed_at: results.map(result => result.observed_at).sort()[0],
		stale: results.some(result => result.stale)
	}
}

function appraise(build: BuildParts, { table, uniques, gems }: Awaited<ReturnType<typeof priceTable>>) {
	// Longest names first, so "Greater Desert Rune" is not also counted as "Desert Rune".
	const socketables = [...table.values()]
		.filter(price => price.category !== 'LineageSupportGems')
		.sort((a, b) => b.name.length - a.name.length)
	const components: {
		slot: string
		item: string
		name: string
		category: Category | 'SharedTrade'
		quantity: number
		unit_value: number
		value: number
	}[] = []
	const unpriced: { slot: string; name: string; reason: string }[] = []
	for (const item of build.items) {
		let text = item.text
		for (const price of socketables) {
			const quantity = text.split(price.name).length - 1
			if (!quantity) continue
			text = text.replaceAll(price.name, '')
			components.push({
				slot: item.slot,
				item: item.name,
				name: price.name,
				category: price.category,
				quantity,
				unit_value: round(price.value),
				value: round(price.value * quantity)
			})
		}
		const unique = item.rarity === 'UNIQUE'
		if (unique) {
			const matches = uniques.filter(
				p =>
					p.name === item.name &&
					p.corrupted === /^Corrupted\s*$/im.test(text) &&
					(!p.base || text.includes(p.base)) &&
					(!p.variant || text.includes(p.variant))
			)
			if (matches.length === 1) {
				const p = matches[0]
				components.push({
					slot: item.slot,
					item: item.name,
					name: [p.name, p.variant].filter(Boolean).join(' · '),
					category: p.category,
					quantity: 1,
					unit_value: p.value,
					value: p.value
				})
				continue
			}
		}
		unpriced.push({
			slot: item.slot,
			name: item.name,
			reason: unique
				? 'No unambiguous price for this unique base and variant.'
				: 'No comparable estimate for this item.'
		})
	}
	for (const skill of build.skills) {
		for (const name of [skill.name, ...skill.supports]) {
			const lineage = table.get(name)
			const price = lineage?.category === 'LineageSupportGems' ? lineage : gems.get(name)
			if (!price) continue
			components.push({
				slot: `Skill: ${skill.name}`,
				item: skill.name,
				name,
				category: price.category,
				quantity: 1,
				unit_value: round(price.value),
				value: round(price.value)
			})
		}
	}
	return { total: round(components.reduce((sum, component) => sum + component.value, 0)), components, unpriced }
}

/** Prices the exchange goods in a build, and gems that players priced on trade. The total is a lower bound. */
export async function valueBuild(
	build: BuildParts,
	leagueName: string | undefined,
	currency: Currency,
	sources: Sources = {}
) {
	const league = sources.quotes && leagueName ? leagueName : await resolveLeague(leagueName)
	const prices = await priceTable(league, currency, [build], sources)
	const { observed_at, stale } = prices
	return { league, currency, source, observed_at, stale, ...appraise(build, prices) }
}

const GEAR: Record<string, string> = {
	Helmet: 'armour.helmet',
	'Body Armour': 'armour.chest',
	Gloves: 'armour.gloves',
	Boots: 'armour.boots',
	Amulet: 'accessory.amulet',
	Ring: 'accessory.ring',
	Belt: 'accessory.belt'
}
// The trade categories of weapon slot items by item class, from PoB2's TradeHelpers.getTradeCategory.
const WEAPONS: Record<string, string> = {
	Bow: 'weapon.bow',
	Crossbow: 'weapon.crossbow',
	Quarterstaff: 'weapon.warstaff',
	Warstaff: 'weapon.warstaff',
	Staff: 'weapon.staff',
	'Two Hand Sword': 'weapon.twosword',
	'Two Hand Axe': 'weapon.twoaxe',
	'Two Hand Mace': 'weapon.twomace',
	'One Hand Sword': 'weapon.onesword',
	'One Hand Axe': 'weapon.oneaxe',
	'One Hand Mace': 'weapon.onemace',
	Spear: 'weapon.spear',
	Flail: 'weapon.flail',
	Sceptre: 'weapon.sceptre',
	Wand: 'weapon.wand',
	Dagger: 'weapon.dagger',
	Claw: 'weapon.claw',
	Talisman: 'weapon.talisman',
	Shield: 'armour.shield',
	Buckler: 'armour.buckler',
	Focus: 'armour.focus',
	Quiver: 'armour.quiver'
}

/**
 * The unique and rare items of a target build that the current build lacks, in buying order: weapons, then other
 * uniques, then rares, cheapest first. Uniques, socketed goods and gems get market prices. No source prices a rare, so
 * the total is a lower bound. Each item gets a trade search for its rolls: a unique for its variable rolls, a rare
 * armour piece, accessory or weapon by its trade category up to the current level.
 */
export async function planGear(
	target: BuildParts,
	current: (BuildParts & Pick<NormalizedBuild, 'level'>) | undefined,
	leagueName: string | undefined,
	currency: Currency,
	budget?: number,
	sources: Sources = {},
	status: Where['status'] = 'available'
) {
	const league = sources.quotes && leagueName ? leagueName : await resolveLeague(leagueName)
	const prices = await priceTable(league, currency, [target], sources)
	const { components } = appraise(target, prices)
	const key = (item: BuildParts['items'][number]) => (item.rarity === 'UNIQUE' ? item.name : item.text)
	const owned = (current?.items ?? []).map(key)
	const steps = target.items.flatMap(item => {
		if (!['UNIQUE', 'RARE'].includes(item.rarity)) return []
		const have = owned.indexOf(key(item))
		if (have >= 0) {
			// Each owned item covers one slot, so a second Greentusk still needs buying.
			owned.splice(have, 1)
			return []
		}
		const parts = components.filter(part => part.slot === item.slot)
		const step = {
			slot: item.slot,
			item: item.name,
			base: item.base,
			rarity: item.rarity,
			price: parts.find(part => part.category.startsWith('Unique'))?.value ?? null,
			socketed: parts
				.filter(part => !part.category.startsWith('Unique'))
				.map(({ name, quantity, value }) => ({ name, quantity, value })),
			requires_level: Number(/^LevelReq: (\d+)/m.exec(item.text)?.[1]) || null
		}
		const unique = item.rarity === 'UNIQUE'
		const mods = buildRolls(item.text, unique)
		// A rare weapon of an unknown class keeps its exact base.
		const category = unique
			? undefined
			: (GEAR[item.slot.replace(/ \d$/, '')] ??
				(item.slot.startsWith('Weapon') ? WEAPONS[sources.classes?.get(item.base) ?? ''] : undefined))
		const level = category ? current?.level : undefined
		const base = category ? undefined : item.base
		const { url, look_for, stats } = shoppingSearch(league, base, mods, {
			status,
			...(unique ? { name: item.name } : { category, level })
		})
		const label = unique ? item.name : `Rare like ${item.name}`
		const plan = {
			slot: item.slot,
			goal: look_for.length ? `${label}: ${look_for.join(', ')}` : label,
			target: unique ? item.name : item.text,
			search: {
				status,
				...(base && { base }),
				...(category && { category }),
				...(level && { max_level: level }),
				stats
			},
			...(url && { trade_url: url }),
			...(step.price !== null && { expected_price: step.price }),
			bought: false
		}
		return [{ ...step, search: url, look_for, mods: mods.map(mod => mod.display), plan }]
	})
	const rank = (step: (typeof steps)[number]) =>
		step.slot.startsWith('Weapon') ? 0 : step.rarity === 'UNIQUE' ? 1 : 2
	steps.sort((a, b) => rank(a) - rank(b) || (a.price ?? Number.MAX_VALUE) - (b.price ?? Number.MAX_VALUE))
	const known = new Set(current?.skills.flatMap(skill => [skill.name, ...skill.supports]))
	const gems = components
		.filter(part => part.slot.startsWith('Skill: ') && !known.has(part.name))
		.map(({ item, name, value }) => ({ skill: item, name, value }))
	const total = round(
		[
			...steps.flatMap(step => [step.price ?? 0, ...step.socketed.map(part => part.value)]),
			...gems.map(gem => gem.value)
		].reduce((sum, value) => sum + value, 0)
	)
	return {
		league,
		currency,
		source,
		observed_at: prices.observed_at,
		stale: prices.stale,
		level: current?.level ?? null,
		steps: steps.map(({ plan, ...step }) => step),
		gems,
		total,
		unpriced: steps.filter(step => step.price === null).length,
		budget: budget ?? null,
		remaining: budget === undefined ? null : round(budget - total),
		// The steps as plan slots, in the same order. Add a name to save it with save_build_plan.
		plan: { league, currency, ...(budget !== undefined && { budget }), slots: steps.map(step => step.plan) }
	}
}

/** Compares two builds' stats against the cost of moving from one to the other. */
export async function compareUpgrade(
	baseline: BuildParts & Pick<NormalizedBuild, 'stats'>,
	candidate: BuildParts & Pick<NormalizedBuild, 'stats'>,
	leagueName: string | undefined,
	currency: Currency,
	cost?: number,
	sources: Sources = {}
) {
	const league = sources.quotes && leagueName ? leagueName : await resolveLeague(leagueName)
	const prices = await priceTable(league, currency, [baseline, candidate], sources)
	const { observed_at, stale } = prices
	const before = appraise(baseline, prices)
	const after = appraise(candidate, prices)
	const spend = cost ?? round(after.total - before.total)
	const previous = new Map(baseline.items.map(item => [item.slot, item]))
	const next = new Map(candidate.items.map(item => [item.slot, item]))
	const changed_items = [...new Set([...previous.keys(), ...next.keys()])]
		.filter(slot => previous.get(slot)?.text !== next.get(slot)?.text)
		.map(slot => ({ slot, from: previous.get(slot)?.name ?? null, to: next.get(slot)?.name ?? null }))
	const stats = Object.entries(candidate.stats).flatMap(([stat, value]) => {
		const base = baseline.stats[stat]
		if (!(Number.isFinite(base) && Number.isFinite(value)) || base === value) return []
		const delta = value - base
		return [
			{
				stat,
				baseline: base,
				candidate: value,
				delta: round(delta),
				change_percent: base ? round((delta / Math.abs(base)) * 100) : null,
				per_currency: spend > 0 ? round(delta / spend) : null
			}
		]
	})
	stats.sort((a, b) => Math.abs(b.change_percent ?? 0) - Math.abs(a.change_percent ?? 0))
	const changedSlots = new Set(changed_items.map(change => change.slot))
	return {
		league,
		currency,
		source,
		observed_at,
		stale,
		cost: { value: spend, estimated: cost === undefined },
		changed_items,
		stats,
		stats_source: 'Stats saved in each build. Recalculate both builds first for fresh values.',
		unpriced: after.unpriced.filter(item => changedSlots.has(item.slot))
	}
}
