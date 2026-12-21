import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { TRPCError } from '@trpc/server'
import { z } from 'zod'
import type { Bindings } from '../auth'
import { addTool } from '../tools'
import { publicProcedure, t } from '../trpc'
import {
	activeRelease,
	type Catalog,
	CatalogGap,
	type Entry,
	type Kind,
	kinds,
	loadCatalog,
	revisionSchema
} from './catalog'
import {
	art,
	availableMods,
	explain,
	inspect,
	meta,
	related,
	repoeArt,
	resolve,
	search,
	statSources,
	summary,
	supports,
	tiers
} from './ops'

export { CatalogGap, type Entry, entries, type Kind, kinds, loadCatalog, type Snapshot } from './catalog'

const revision = revisionSchema.optional().describe('Catalog revision. Omit it to use the active release.')
const ref = z.string().trim().min(1).max(200)
const query = z.string().max(200).optional().describe('Words to match in names, text, tags and stat IDs.')
const page = {
	query,
	limit: z.number().int().min(1).max(200).default(50),
	offset: z.number().int().min(0).default(0),
	revision
}
const passives: readonly Kind[] = ['keystone', 'notable', 'node']
const items: readonly Kind[] = ['unique', 'base']
const generations = z.enum(['prefix', 'suffix', 'implicit', 'corrupted'])

async function withCatalog<T>(env: Bindings, requested: string | undefined, run: (catalog: Catalog) => T) {
	try {
		return run(await loadCatalog(env, requested))
	} catch (cause) {
		if (cause instanceof CatalogGap) {
			// biome-ignore lint/style/useErrorCause: TRPCError accepts its cause in the first argument.
			throw new TRPCError({ code: 'NOT_FOUND', message: cause.message, cause })
		}
		throw cause
	}
}

const passiveNode = (entry: Entry) => ({
	...entry.fields,
	id: entry.id,
	kind: entry.kind,
	name: entry.name,
	text: entry.text,
	stats: entry.stats
})

const searchArgs = {
	...page,
	query: z.string().max(200).default(''),
	kinds: z.array(z.enum(kinds)).max(kinds.length).optional(),
	tags: z.array(z.string().max(60)).max(10).optional()
}
function entryDetails(catalog: Catalog, id: string) {
	const entry = resolve(catalog, id, kinds)
	return { catalog: meta(catalog), entry, related: related(catalog, entry) }
}
export const router = t.router({
	search: publicProcedure
		.input(z.object(searchArgs))
		.query(({ ctx, input }) => withCatalog(ctx.env, input.revision, catalog => search(catalog, input))),
	get: publicProcedure
		.input(z.object({ id: ref, revision }))
		.query(({ ctx, input }) => withCatalog(ctx.env, input.revision, catalog => entryDetails(catalog, input.id))),
	tree: publicProcedure.input(z.object({ revision }).default({})).query(({ ctx, input }) =>
		withCatalog(ctx.env, input.revision, catalog => ({
			catalog: meta(catalog),
			nodes: catalog.entries.filter(entry => passives.includes(entry.kind)).map(passiveNode)
		}))
	),
	freshness: publicProcedure.input(z.object({ revision }).default({})).query(async ({ ctx, input }) => {
		const active = await activeRelease(ctx.env)
		return withCatalog(ctx.env, input.revision ?? active?.revision, ({ snapshot }) => ({
			...snapshot,
			active,
			ageDays: Math.floor((Date.now() - Date.parse(snapshot.retrievedAt)) / 86_400_000)
		}))
	}),
	explain: publicProcedure
		.input(z.object({ topic: ref, revision }))
		.query(({ ctx, input }) => withCatalog(ctx.env, input.revision, catalog => explain(catalog, input.topic))),
	statSources: publicProcedure
		.input(z.object({ stat: ref, revision }))
		.query(({ ctx, input }) => withCatalog(ctx.env, input.revision, catalog => statSources(catalog, input.stat))),
	// About 460 kB of JSON, 70 kB gzipped, for game 1.0.0.4.3. Clients keep it for the session.
	art: publicProcedure.input(z.object({ revision }).default({})).query(async ({ ctx, input }) => {
		const [found, extra] = await Promise.all([
			withCatalog(ctx.env, input.revision, catalog => ({ catalog: meta(catalog), ...art(catalog) })),
			repoeArt()
		])
		return {
			...found,
			unique: { ...extra.unique, ...found.unique },
			base: { ...extra.base, ...found.base },
			gem: { ...extra.gem, ...found.gem }
		}
	})
})

export function register(mcp: McpServer, env: Bindings) {
	function tool<S extends z.ZodRawShape & { revision: typeof revision }>(
		name: string,
		description: string,
		shape: S,
		run: (catalog: Catalog, input: z.output<z.ZodObject<S>>) => object
	) {
		addTool(mcp, name, `${description} Results name the catalog revision and its coverage.`, shape, async input =>
			run(await loadCatalog(env, (input as { revision?: string }).revision), input)
		)
	}
	type ListInput = { query?: string; limit: number; offset: number } & Record<string, unknown>
	const list =
		(listed: readonly Kind[], where?: (entry: Entry, input: ListInput) => boolean) =>
		(catalog: Catalog, input: ListInput) =>
			search(
				catalog,
				{ query: input.query, limit: input.limit, offset: input.offset, kinds: listed },
				where && (entry => where(entry, input))
			)

	tool(
		'search_catalog',
		'Search all Studio catalog kinds including effects, with optional tags and pagination.',
		searchArgs,
		search
	)
	tool(
		'get_catalog_entry',
		'Read the catalog record and its related entries.',
		{ id: ref, revision },
		(catalog, input) => entryDetails(catalog, input.id)
	)
	tool(
		'inspect_spell_gem',
		'Show a spell gem with per-level values, applied effects, compatible supports and uniques that grant it.',
		{ name: ref.describe('Gem ID or name.'), level: z.number().int().min(1).max(40).optional(), revision },
		(catalog, input) => {
			const entry = resolve(catalog, input.name, ['spell'])
			const levels = Array.isArray(entry.fields.levels) ? (entry.fields.levels as { level: number }[]) : []
			const level = input.level ? (levels.filter(item => item.level <= (input.level ?? 0)).at(-1) ?? null) : null
			return { ...inspect(catalog, entry), level }
		}
	)
	tool(
		'inspect_support_gem',
		'Show a support gem with the tags it requires and excludes, its family conflicts and the spells it can support.',
		{ name: ref.describe('Gem ID or name.'), revision },
		(catalog, input) => inspect(catalog, resolve(catalog, input.name, ['support']))
	)
	tool(
		'list_all_spells',
		'List spell gems. Filter by text, tag, element and maximum level-1 cost.',
		{
			...page,
			tag: z.string().max(60).optional(),
			element: z.enum(['fire', 'cold', 'lightning', 'chaos', 'physical']).optional(),
			max_cost: z.number().min(0).optional()
		},
		list(['spell'], (entry, { tag, element, max_cost }) => {
			const cost = (entry.fields.levels as { cost?: number }[] | undefined)?.[0]?.cost
			return (
				(!tag || entry.tags.includes(String(tag))) &&
				(!element || entry.tags.includes(String(element))) &&
				(max_cost === undefined || (cost !== undefined && cost <= Number(max_cost)))
			)
		})
	)
	tool(
		'list_all_supports',
		'List support gems. Filter by text and tag, or only supports compatible with one spell.',
		{ ...page, tag: z.string().max(60).optional(), for_spell: ref.optional().describe('Spell ID or name.') },
		(catalog, input) => {
			const spell = input.for_spell ? resolve(catalog, input.for_spell, ['spell']) : null
			return search(
				catalog,
				{ ...input, kinds: ['support'], tags: input.tag ? [input.tag] : undefined },
				spell ? support => supports(spell, support) : undefined
			)
		}
	)
	tool('list_all_keystones', 'List keystone passives.', page, list(['keystone']))
	tool(
		'inspect_keystone',
		'Show a keystone passive with its stats, position and neighbours.',
		{ name: ref.describe('Passive ID, game ID or name.'), revision },
		(catalog, input) => inspect(catalog, resolve(catalog, input.name, ['keystone']))
	)
	tool(
		'list_all_notables',
		'List notable passives, including ascendancy notables. Filter by text or ascendancy.',
		{ ...page, ascendancy: z.string().max(60).optional() },
		list(['notable'], (entry, { ascendancy }) => !ascendancy || entry.fields.ascendancy === ascendancy)
	)
	tool(
		'inspect_passive_node',
		'Show any passive node with its stats, coordinates, class or ascendancy restriction and neighbours.',
		{ name: ref.describe('Passive ID, game ID or name.'), revision },
		(catalog, input) => inspect(catalog, resolve(catalog, input.name, passives))
	)
	tool(
		'search_items',
		'Rank unique and base items by name, text, tags and stats.',
		{
			query: ref,
			slot: z.string().max(40).optional(),
			limit: z.number().int().min(1).max(100).default(20),
			revision
		},
		(catalog, input) =>
			search(catalog, { ...input, kinds: items }, entry => !input.slot || entry.fields.slot === input.slot)
	)
	tool(
		'list_all_uniques',
		'List unique items. Filter by text or equipment slot.',
		{ ...page, slot: z.string().max(40).optional() },
		list(['unique'], (entry, { slot }) => !slot || entry.fields.slot === slot)
	)
	tool(
		'inspect_unique',
		'Show a unique item with its base, modifier lines, variants and granted skills.',
		{ name: ref.describe('Unique ID or name.'), revision },
		(catalog, input) => inspect(catalog, resolve(catalog, input.name, ['unique']))
	)
	tool(
		'list_all_base_items',
		'List base items. Filter by text, equipment slot or item class.',
		{ ...page, slot: z.string().max(40).optional(), item_class: z.string().max(60).optional() },
		list(
			['base'],
			(entry, { slot, item_class }) =>
				(!slot || entry.fields.slot === slot) && (!item_class || entry.fields.class === item_class)
		)
	)
	tool(
		'inspect_base_item',
		'Show a base item with implicits, requirements, uniques on it and the prefixes and suffixes it can roll.',
		{ name: ref.describe('Base ID or name.'), item_level: z.number().int().min(1).max(100).default(100), revision },
		(catalog, input) => inspect(catalog, resolve(catalog, input.name, ['base']), input.item_level)
	)
	tool(
		'inspect_mod',
		'Show a modifier with its values, family tiers, spawn weights and eligible bases.',
		{ name: ref.describe('Mod ID or name.'), revision },
		(catalog, input) => inspect(catalog, resolve(catalog, input.name, ['mod']))
	)
	tool(
		'list_all_mods',
		'List modifiers. Filter by text, generation type, family or a base tag with positive weight.',
		{
			...page,
			generation: generations.optional(),
			group: z.string().max(80).optional(),
			tag: z.string().max(60).optional()
		},
		list(
			['mod'],
			(entry, { generation, group, tag }) =>
				(!generation || entry.fields.generation === generation) &&
				(!group || entry.fields.group === group) &&
				(!tag || Number((entry.fields.weights as Record<string, number> | undefined)?.[String(tag)]) > 0)
		)
	)
	tool(
		'search_mods_by_stat',
		'Find modifiers by exact stat ID, or by words in stat IDs and modifier text. Lists related stat IDs.',
		{ stat: ref.describe('Stat ID or text, such as fire_damage_+% or "fire resistance".'), revision },
		(catalog, input) => {
			const { sources, ...rest } = statSources(catalog, input.stat)
			return { ...rest, mods: sources.filter(source => source.kind === 'mod') }
		}
	)
	tool(
		'get_mod_tiers',
		'List every tier in a modifier family. Tier 1 is the highest level.',
		{ mod: ref.describe('Mod family, mod ID or mod name.'), revision },
		(catalog, input) => {
			const mod = catalog.entries.find(
				entry =>
					entry.kind === 'mod' &&
					(entry.id === input.mod || entry.name.toLowerCase() === input.mod.toLowerCase())
			)
			const group = mod ? String(mod.fields.group) : input.mod
			const found = tiers(catalog, group)
			if (!found.length)
				throw new CatalogGap(
					`No modifier family matches "${input.mod}" in catalog ${catalog.snapshot.revision}.`
				)
			return { catalog: meta(catalog), group, tiers: found }
		}
	)
	tool(
		'get_available_mods',
		'List modifiers that can roll on a base at an item level. Uses ordered spawn weights and shows each share of its pool.',
		{
			base: ref.describe('Base ID or name.'),
			item_level: z.number().int().min(1).max(100).default(100),
			generation: generations.optional(),
			revision
		},
		(catalog, input) => {
			const base = resolve(catalog, input.base, ['base'])
			return {
				catalog: meta(catalog),
				base: summary(base),
				item_level: input.item_level,
				...availableMods(catalog, base, input.item_level, input.generation)
			}
		}
	)
	tool(
		'explain_mechanic',
		'Explain a mechanic in plain words. Separates the verified rule from interpretation and lists formula, stats and sources.',
		{ mechanic: ref.describe('Mechanic name or ID, such as ignite or armour.'), revision },
		(catalog, input) => explain(catalog, input.mechanic)
	)
	tool(
		'find_stat_sources',
		'Find gems, passives, ascendancy nodes, uniques, bases and mods that grant a stat. Exact stat IDs rank first.',
		{ stat: ref.describe('Stat ID or text fragment.'), revision },
		(catalog, input) => statSources(catalog, input.stat)
	)

	for (const [name, uri, group] of [
		['Game data: items', 'poe2://game-data/items', ['unique', 'base', 'mod']],
		['Game data: passives', 'poe2://game-data/passives', passives],
		['Game data: skills', 'poe2://game-data/skills', ['spell', 'support']]
	] satisfies [string, string, readonly Kind[]][]) {
		mcp.registerResource(name, uri, { mimeType: 'application/json' }, async () => {
			const catalog = await loadCatalog(env)
			const permitted = new Set(
				catalog.snapshot.sources
					.filter(source => source.permittedUses.includes('redistribution'))
					.map(source => source.id)
			)
			const records = catalog.entries
				.filter(entry => group.includes(entry.kind) && permitted.has(entry.source))
				.map(({ id, kind, name, tags }) => ({ id, kind, name, tags }))
			return {
				contents: [
					{
						uri,
						mimeType: 'application/json',
						text: JSON.stringify({
							catalog: meta(catalog),
							sources: catalog.snapshot.sources,
							bulkCoverage:
								permitted.size === catalog.snapshot.sources.length
									? 'all permitted records'
									: 'restricted by source',
							records
						})
					}
				]
			}
		})
	}
}
