import { z } from 'zod'
import { sharedFamily, supportFit, spawnWeight as weightFor } from '../rules/validate'
import { type Catalog, CatalogGap, type Entry, type Kind } from './catalog'

export type Summary = { id: string; kind: Kind; name: string; tags: string[]; text: string; note?: string }

const strings = (value: unknown) =>
	(Array.isArray(value) ? value : [value]).filter((item): item is string => typeof item === 'string')
const number = (value: unknown) => (typeof value === 'number' ? value : 0)
const words = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean)

export function summary(entry: Entry, note?: string): Summary {
	const { id, kind, name, tags, text } = entry
	return note ? { id, kind, name, tags, text, note } : { id, kind, name, tags, text }
}

export function meta({ snapshot: { revision, game, tree, coverage } }: Catalog) {
	return { revision, game, tree, coverage }
}

/** Image path without extension, then width and height in inventory cells. */
export type ArtCells = [path: string, width: number, height: number]
const artByCatalog = new WeakMap<Catalog, Record<'unique' | 'base' | 'gem', Record<string, ArtCells>>>()

/** Inventory art by name for uniques, bases (runes included) and gems. Built once per loaded release. */
export function art(catalog: Catalog) {
	let maps = artByCatalog.get(catalog)
	if (maps) return maps
	maps = { unique: {}, base: {}, gem: {} }
	// Gems sort before bases, so a gem base that repeats a gem name is skipped.
	for (const { kind, name, fields } of catalog.entries) {
		const found = fields.art as { path: string; width: number; height: number } | undefined
		const group = kind === 'spell' || kind === 'support' ? 'gem' : kind
		if (found && (group === 'gem' || group === 'unique' || (group === 'base' && !maps.gem[name])))
			maps[group][name] ??= [found.path, found.width, found.height]
	}
	artByCatalog.set(catalog, maps)
	return maps
}

// RePoE has art for items that the catalog lacks, such as The Leviathan, or every base before a release with art.
const repoeItem = z.object({
	name: z.string(),
	item_class: z.string().optional(),
	release_state: z.string().optional(),
	inventory_width: z.number().int().min(1).max(4),
	inventory_height: z.number().int().min(1).max(4),
	visual_identity: z.object({ dds_file: z.string().regex(/^Art\/[\w /'-]+\.dds$/) })
})

async function repoeRows(file: string) {
	try {
		const response = await fetch(`https://repoe-fork.github.io/poe2/${file}`, {
			cf: { cacheEverything: true, cacheTtl: 86_400 }
		})
		if (!response.ok) return []
		return Object.values((await response.json()) as Record<string, unknown>).flatMap(row => {
			const parsed = repoeItem.safeParse(row)
			return parsed.success ? [parsed.data] : []
		})
	} catch {
		return []
	}
}

/** Art by name from RePoE, cached by Cloudflare for a day. Empty when RePoE cannot be reached. */
export async function repoeArt() {
	const maps: ReturnType<typeof art> = { unique: {}, base: {}, gem: {} }
	const [uniques, bases] = await Promise.all([repoeRows('uniques.json'), repoeRows('base_items.min.json')])
	const cells = (row: z.output<typeof repoeItem>): ArtCells => [
		row.visual_identity.dds_file.slice(0, -4),
		row.inventory_width,
		row.inventory_height
	]
	for (const row of uniques) maps.unique[row.name] ??= cells(row)
	for (const row of bases)
		if (row.release_state === 'released')
			maps[row.item_class?.endsWith('Skill Gem') ? 'gem' : 'base'][row.name] ??= cells(row)
	return maps
}

function score(entry: Entry, query: string) {
	const name = entry.name.toLowerCase()
	if (name === query || entry.id.toLowerCase() === query) return 100
	const haystack = `${entry.text} ${entry.tags.join(' ')} ${entry.stats.join(' ')}`.toLowerCase()
	let total = name.startsWith(query) ? 60 : name.includes(query) ? 40 : 0
	for (const word of words(query)) {
		if (name.includes(word)) total += 10
		else if (haystack.includes(word)) total += 3
		else return 0
	}
	return total
}

export type SearchInput = {
	query?: string
	kinds?: readonly Kind[]
	tags?: string[]
	limit?: number
	offset?: number
}

export function search(
	catalog: Catalog,
	{ query = '', kinds, tags, limit = 25, offset = 0 }: SearchInput,
	where?: (entry: Entry) => boolean
) {
	const key = query.trim().toLowerCase()
	const matches: [number, Entry][] = []
	for (const entry of catalog.entries) {
		if (kinds && !kinds.includes(entry.kind)) continue
		if (tags?.some(tag => !entry.tags.includes(tag)) || (where && !where(entry))) continue
		const value = key ? score(entry, key) : 1
		if (value) matches.push([value, entry])
	}
	matches.sort(([a, x], [b, y]) => b - a || x.name.localeCompare(y.name))
	return {
		catalog: meta(catalog),
		total: matches.length,
		results: matches.slice(offset, offset + limit).map(([value, entry]) => ({ ...summary(entry), score: value }))
	}
}

/** Find a record by ID, game ID or exact name, or report close matches. */
export function resolve(catalog: Catalog, ref: string, kinds: readonly Kind[]) {
	const key = ref.trim()
	const entry =
		catalog.byId.get(key) ??
		catalog.entries.find(
			({ kind, name, fields }) =>
				kinds.includes(kind) &&
				(name.toLowerCase() === key.toLowerCase() || fields.gameId === key || fields.skillId === key)
		)
	if (entry && kinds.includes(entry.kind)) return entry
	const close = search(catalog, { query: key, kinds, limit: 5 }).results.map(result => result.name)
	throw new CatalogGap(
		`No ${kinds.join(' or ')} matches "${key}" in catalog ${catalog.snapshot.revision}.${close.length ? ` Close matches: ${close.join(', ')}.` : ''}`
	)
}

export function supports(skill: Entry, support: Entry) {
	return supportFit(skill, support, []).fit === 'compatible'
}
function spawnWeight(mod: Entry, base: Entry) {
	return weightFor(mod, base)?.weight ?? 0
}

/** Mods that can roll on a base at an item level, grouped by generation type, with their share of the pool weight. */
export function availableMods(catalog: Catalog, base: Entry, itemLevel = 100, generation?: string) {
	const pools: Record<string, (Summary & { group: string; level: number; weight: number; chance: number })[]> = {}
	for (const mod of catalog.entries) {
		const level = number(mod.fields.level)
		const type = String(mod.fields.generation)
		if (mod.kind !== 'mod' || level > itemLevel || (generation && type !== generation)) continue
		const weight = spawnWeight(mod, base)
		if (weight <= 0) continue
		pools[type] ??= []
		pools[type].push({ ...summary(mod), group: String(mod.fields.group), level, weight, chance: 0 })
	}
	for (const [type, pool] of Object.entries(pools)) {
		const total = pool.reduce((sum, mod) => sum + mod.weight, 0)
		for (const mod of pool) {
			mod.chance = Math.round((mod.weight / total) * 10_000) / 10_000
			mod.note = `${Math.round(mod.chance * 1000) / 10}% of ${type} weight · level ${mod.level}`
		}
		pool.sort((a, b) => a.group.localeCompare(b.group) || a.level - b.level)
	}
	return pools
}

/** Mods in one family, highest level first. Tier 1 is the best tier. */
export function tiers(catalog: Catalog, group: string) {
	return catalog.entries
		.filter(entry => entry.kind === 'mod' && entry.fields.group === group)
		.sort((a, b) => number(b.fields.level) - number(a.fields.level))
		.map((mod, index) => ({
			...summary(mod, `T${index + 1} · level ${number(mod.fields.level)}`),
			tier: index + 1,
			level: number(mod.fields.level),
			values: mod.fields.values ?? null
		}))
}

const generic = new Set([
	'base',
	'damage',
	'maximum',
	'minimum',
	'increased',
	'reduced',
	'more',
	'less',
	'chance',
	'the',
	'and',
	'with',
	'from',
	'your',
	'you',
	'per',
	'final',
	'added',
	'adds'
])

/** Records that grant a stat: exact stat ID matches first, then lexical matches on stat IDs and text. */
export function statSources(catalog: Catalog, stat: string) {
	const key = stat.trim().toLowerCase()
	const terms = words(key)
	const exact: (Summary & { match: 'exact' | 'lexical'; via: string })[] = []
	const lexical: typeof exact = []
	for (const entry of catalog.entries) {
		if (entry.kind === 'effect') continue
		const id = entry.stats.find(item => item.toLowerCase() === key)
		if (id) {
			exact.push({ ...summary(entry, id), match: 'exact', via: id })
			continue
		}
		const via = [...entry.stats, ...entry.text.split('\n')].find(line =>
			terms.every(term => line.toLowerCase().includes(term))
		)
		if (via) lexical.push({ ...summary(entry, via), match: 'lexical', via })
	}
	const tokens = new Set(key.split(/[^a-z]+/).filter(token => token.length > 2 && !generic.has(token)))
	const related = [...new Set(catalog.entries.flatMap(entry => entry.stats))]
		.filter(
			id =>
				id.toLowerCase() !== key &&
				id
					.toLowerCase()
					.split(/[^a-z]+/)
					.some(token => tokens.has(token))
		)
		.sort()
		.slice(0, 20)
	return { catalog: meta(catalog), stat, exact: exact.length, sources: [...exact, ...lexical], related }
}

/** Linked records for any entry, resolved to summaries. */
export function related(catalog: Catalog, entry: Entry, itemLevel = 100): Record<string, Summary[]> {
	const refs = (ids: unknown, note?: (item: Entry) => string) =>
		strings(ids).flatMap(id => {
			const item = catalog.byId.get(id)
			return item ? [summary(item, note?.(item))] : []
		})
	const others = (kind: Kind, test: (item: Entry) => boolean, note?: (item: Entry) => string) =>
		catalog.entries
			.filter(item => item.kind === kind && item !== entry && test(item))
			.map(item => summary(item, note?.(item)))
	switch (entry.kind) {
		case 'spell':
			return {
				effects: refs(entry.fields.effects),
				supports: others('support', support => supports(entry, support)),
				uniques: others('unique', unique => strings(unique.fields.grants).includes(entry.id))
			}
		case 'support':
			return {
				effects: refs(entry.fields.effects),
				spells: others('spell', spell => supports(spell, entry)),
				conflicts: entry.fields.family
					? others(
							'support',
							support => Boolean(sharedFamily(support, entry)),
							() => 'same family'
						)
					: []
			}
		case 'unique':
			return { base: refs(entry.fields.base), grants: refs(entry.fields.grants) }
		case 'base': {
			const pools = availableMods(catalog, entry, itemLevel)
			return {
				implicits: refs(entry.fields.implicits),
				prefixes: pools.prefix ?? [],
				suffixes: pools.suffix ?? [],
				uniques: others('unique', unique => unique.fields.base === entry.id)
			}
		}
		case 'mod':
			return {
				tiers: tiers(catalog, String(entry.fields.group)),
				bases: others(
					'base',
					base => spawnWeight(entry, base) > 0,
					base => `weight ${spawnWeight(entry, base)}`
				)
			}
		case 'effect':
			return {
				gems: catalog.entries
					.filter(item => strings(item.fields.effects).includes(entry.id))
					.map(item => summary(item)),
				sources: catalog.entries
					.filter(item => item.kind !== 'effect' && item.stats.some(stat => entry.stats.includes(stat)))
					.map(item => summary(item, item.stats.filter(stat => entry.stats.includes(stat)).join(', ')))
			}
		default:
			return { neighbors: refs(entry.fields.neighbors, item => String(item.fields.type)) }
	}
}

export function inspect(catalog: Catalog, entry: Entry, itemLevel?: number) {
	return { catalog: meta(catalog), entry, ...related(catalog, entry, itemLevel) }
}

/** Explain a mechanic with its sources. Unmatched topics fall back to stat lookup. */
export function explain(catalog: Catalog, topic: string) {
	const direct = catalog.byId.get(topic.trim())
	const matches = search(catalog, { query: topic, kinds: ['effect'], limit: 6 }).results
	const match = direct?.kind === 'effect' ? direct : matches[0] && catalog.byId.get(matches[0].id)
	const base = { catalog: meta(catalog), query: topic }
	if (!match) {
		const lookup = statSources(catalog, topic)
		if (!lookup.sources.length) {
			throw new CatalogGap(`No mechanic or stat matches "${topic}" in catalog ${catalog.snapshot.revision}.`)
		}
		return {
			...base,
			match: null,
			explanation: null,
			interpretation: null,
			verified: false,
			formula: null,
			stats: lookup.related,
			gems: [],
			sources: lookup.sources as Summary[],
			alternatives: []
		}
	}
	const { gems = [], sources = [] } = related(catalog, match)
	return {
		...base,
		match: summary(match),
		explanation: match.text,
		interpretation: typeof match.fields.interpretation === 'string' ? match.fields.interpretation : null,
		verified: match.fields.verified === true,
		formula: typeof match.fields.formula === 'string' ? match.fields.formula : null,
		stats: match.stats,
		gems,
		sources,
		alternatives: matches.filter(item => item.id !== match.id) as Summary[]
	}
}
