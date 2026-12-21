import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { createDb } from '@vaalglass/db'
import { z } from 'zod'
import type { Bindings } from '../auth'
import { parseBuild } from '../build'
import { MAX_CONTENT_CHARS } from '../build/codec'
import { loadCatalog } from '../catalog/catalog'
import { calculationShape, engineOptions } from '../combat/service'
import { type Calculator, calculation } from '../engine'
import { addTool } from '../tools'
import { publicProcedure, t } from '../trpc'
import {
	compareUpgrade,
	exchangeHour,
	leagues,
	marketPrices,
	planGear,
	priceHistory,
	upgradePrices,
	valueBuild
} from './economy'
import { registerEquipment } from './equipment'
import { gameState, readClientLog, readGameConfig } from './game'
import { mappingPlan } from './mapping'
import { categories, currencies } from './market'
import { statuses } from './price'
import { sharedQuotes } from './quotes'
import { readRewards } from './runeshape'
import { readWaystone } from './waystones'

const league = z
	.string()
	.trim()
	.min(1)
	.max(80)
	.optional()
	.describe('Economy league name. Defaults to the main trade league.')
const category = z.enum(categories).describe('poe.ninja exchange category.')
const currency = z.enum(currencies).default('exalted').describe('Currency for values.')
const build = z.string().min(1).max(MAX_CONTENT_CHARS).describe('Path of Building XML or share code.')
const item = z.string().trim().min(1).max(100).describe('Item name or poe.ninja details id.')
const cost = z.number().positive().optional().describe('What the upgrade costs, in the chosen currency.')

const hourArgs = {
	league: z.string().trim().min(1),
	hour: z.number().int().positive().describe('Unix seconds at the start of a completed UTC hour.')
}
const upgradeArgs = { league, currency, baseline: build, candidate: build, cost }
type Db = ReturnType<typeof createDb>
async function upgrade(input: z.output<z.ZodObject<typeof upgradeArgs>>, db: Db) {
	const [baseline, candidate] = await Promise.all([parseBuild(input.baseline), parseBuild(input.candidate)])
	return compareUpgrade(baseline, candidate, input.league, input.currency, input.cost, { gems: gems(db) })
}
const gems = (db: Db) => (league: string, names: string[]) => sharedQuotes(db, league, names)

export const router = t.router({
	hour: publicProcedure.input(z.object(hourArgs)).query(({ input }) => exchangeHour(input.league, input.hour)),
	leagues: publicProcedure.query(() => leagues()),
	upgradePrices: publicProcedure
		.input(z.object({ league, currency }))
		.query(({ input }) => upgradePrices(input.league, input.currency)),
	prices: publicProcedure
		.input(z.object({ league, category, currency }))
		.query(({ input }) => marketPrices(input.league, input.category, input.currency)),
	history: publicProcedure
		.input(z.object({ league, category, item }))
		.query(({ input }) => priceHistory(input.league, input.category, input.item)),
	// A POST, like value, so a build's gem names stay out of URLs.
	quotes: publicProcedure
		.input(
			z.object({
				league: z.string().trim().min(1).max(80),
				names: z.array(z.string().trim().min(1).max(100)).min(1).max(300)
			})
		)
		.mutation(({ ctx, input }) => sharedQuotes(ctx.db, input.league, input.names)),
	value: publicProcedure
		.input(z.object({ league, currency, build }))
		.mutation(async ({ ctx, input }) =>
			valueBuild(await parseBuild(input.build), input.league, input.currency, { gems: gems(ctx.db) })
		),
	upgrade: publicProcedure.input(z.object(upgradeArgs)).mutation(({ ctx, input }) => upgrade(input, ctx.db))
})

export function register(mcp: McpServer, env: Bindings, build: z.ZodType<string>, calculate: Calculator) {
	const db = createDb(env.DB)
	registerEquipment(mcp, build, calculate)
	addTool(mcp, 'list_market_leagues', 'List the leagues available for pricing.', {}, () => leagues())
	addTool(
		mcp,
		'get_shared_quotes',
		'Read league-specific median prices for known rewards from at least three players in the last hour. Missing names have insufficient data. No trade requests.',
		{ league: z.string().trim().min(1).max(80), names: z.array(item).min(1).max(300) },
		async ({ league, names }) => {
			const quotes = await sharedQuotes(db, league, names)
			return { league, quotes, currency: 'exalted', missing: names.filter(name => !Object.hasOwn(quotes, name)) }
		}
	)
	addTool(
		mcp,
		'read_runeshape_rewards',
		'Read English Runeshape reward lines and match known names to shared quotes. Check unrecognized lines. A missing quote or null listing is not a zero price.',
		{
			league: z.string().trim().min(1).max(80),
			lines: z.array(z.object({ text: z.string(), right: z.number().min(0).max(1).default(1) })).min(1)
		},
		async ({ league, lines }) => {
			const found = readRewards(lines)
			const quotes = await sharedQuotes(
				db,
				league,
				found.map(row => row.name)
			)
			return {
				league,
				currency: 'exalted',
				rewards: found.map(({ name, quantity }) => ({
					name,
					quantity,
					quoted: Object.hasOwn(quotes, name),
					unit_price: quotes[name] ?? null
				})),
				unmatched: lines.filter(line => !found.some(row => row.line === line))
			}
		}
	)
	addTool(
		mcp,
		'plan_mapping',
		'Find resistance and attribute gaps, maximum hits, mana sustain and Waystone risks from saved PoB stats, an unverified snapshot or the connected PoB2 calculator with recalculate enabled. Assumed caps use a 75% baseline. Never guarantees survival.',
		{
			...calculationShape,
			build: build.optional(),
			recalculate: z.boolean().default(false),
			snapshot: calculation.optional(),
			waystone: z
				.string()
				.trim()
				.min(1)
				.max(20_000)
				.optional()
				.describe('One English Waystone copied with Ctrl+C.')
		},
		async ({ build, snapshot, waystone, recalculate, ...options }) => {
			if (!build && recalculate) throw new Error('Supply a build to recalculate.')
			if (build && snapshot) throw new Error('Choose either a build or a snapshot.')
			if (!(build || snapshot || waystone)) throw new Error('Supply a build, a snapshot or a Waystone.')
			const saved = build ? await parseBuild(build) : undefined
			const fresh =
				saved && recalculate
					? (await calculate([engineOptions(saved, { ...options, build: saved.xml })]))[0]
					: undefined
			const plan = mappingPlan(fresh?.stats ?? snapshot?.stats ?? saved?.stats ?? {}, saved, fresh?.weaponSet)
			const stone = waystone && readWaystone(waystone, plan)
			if (waystone && !stone) throw new Error('Paste one complete English Waystone.')
			return {
				...(fresh && {
					version: fresh.version,
					skill: fresh.skill,
					weapon_set: fresh.weaponSet,
					assumptions: fresh.assumptions
				}),
				source: fresh
					? 'PoB2 calculator'
					: snapshot
						? 'user-provided snapshot'
						: saved
							? 'saved PoB stats'
							: 'Waystone only',
				warnings: [...(fresh?.unsupported ?? snapshot?.unsupported ?? []), ...(saved?.warnings ?? [])],
				...plan,
				waystone: stone
			}
		}
	)
	addTool(
		mcp,
		'get_exchange_hour',
		'GGG historical PoE 2 currency trading volume and ratios for one completed hour.',
		hourArgs,
		input => exchangeHour(input.league, input.hour)
	)
	addTool(
		mcp,
		'get_market_prices',
		'Exchange prices by league and category from poe.ninja, with volume and 7-day change.',
		{
			league,
			category,
			currency,
			query: z.string().trim().max(100).optional().describe('Filter by item name.'),
			limit: z.number().int().min(1).max(200).default(25)
		},
		async ({ query, limit, ...input }) => {
			const result = await marketPrices(input.league, input.category, input.currency)
			const needle = query?.toLowerCase() ?? ''
			return {
				...result,
				prices: result.prices.filter(price => price.name.toLowerCase().includes(needle)).slice(0, limit)
			}
		}
	)
	addTool(
		mcp,
		'get_price_history',
		'Seven-day percentage trend for a priced item or exact variant ID.',
		{ league, category, item },
		input => priceHistory(input.league, input.category, input.item)
	)
	addTool(
		mcp,
		'estimate_build_value',
		'Estimate prices for exchange goods, matched unique variants, and gems that Vaalglass Helper players priced on trade in the last hour. Lists unpriced items.',
		{ build, league, currency },
		async input => valueBuild(await parseBuild(input.build), input.league, input.currency, { gems: gems(db) })
	)
	addTool(
		mcp,
		'compare_upgrade_value',
		'Estimate improvement per currency. Set recalculate to require a comparison in the connected PoB2 calculator instead of saved stats.',
		{ ...upgradeArgs, baseline: build, candidate: build, recalculate: z.boolean().default(false) },
		async input => {
			if (!input.recalculate) return upgrade(input, db)
			const pair = await Promise.all([parseBuild(input.baseline), parseBuild(input.candidate)])
			const [before, after] = await calculate(pair.map(b => engineOptions(b, { build: b.xml, clean: false })))
			const result = await compareUpgrade(
				{ ...pair[0], stats: before.stats },
				{ ...pair[1], stats: after.stats },
				input.league,
				input.currency,
				input.cost,
				{ gems: gems(db) }
			)
			return {
				...result,
				stats_source: 'PoB2 calculator',
				version: before.version,
				unsupported: [...before.unsupported, ...after.unsupported],
				assumptions: [...before.assumptions, ...after.assumptions]
			}
		}
	)
	addTool(
		mcp,
		'plan_gear',
		'Plan how to buy the gear of a target build, such as a poe.ninja character. Lists each unique and rare item that your current build lacks: weapons first, then other uniques, then rares, cheapest first. Uniques, socketed goods and gems get market prices. Each item gets a trade search: a unique for its variable rolls, a rare for its own rolls with no price, so the total is a lower bound. Jewels and magic items are left out. Name the returned plan and pass it to save_build_plan.',
		{
			target: build.describe(
				'Target PoB XML, share code, or a saved build id and version. For a poe.ninja build, copy the Path of Building code from its page.'
			),
			current: build
				.optional()
				.describe(
					'Path of Building XML or share code of your own build. The plan skips its items and gems. Armour and jewellery searches stop at its level.'
				),
			budget: z.number().positive().optional().describe('What you can spend, in the chosen currency.'),
			league,
			currency,
			status: z
				.enum(statuses)
				.default('available')
				.describe('Listings: securable instant buyout, available adds in person, online in person, any.')
		},
		async input => {
			// Without the catalog, a rare weapon search keeps its exact base.
			const catalog = await loadCatalog(env).catch(() => undefined)
			const classes = new Map(
				catalog?.entries
					.filter(entry => entry.kind === 'base')
					.map(base => [base.name, String(base.fields.class)])
			)
			return planGear(
				await parseBuild(input.target),
				input.current ? await parseBuild(input.current) : undefined,
				input.league,
				input.currency,
				input.budget,
				{ gems: gems(db), classes },
				input.status
			)
		}
	)
	addTool(
		mcp,
		'get_live_game_state',
		'Read a Client.txt excerpt for your characters, map visits and deaths, area, AFK and gateway. A checkpoint respawn identifies a character. Visits do not prove completion. Drops chat, addresses, other players, seeds and raw lines.',
		{
			client_log: z
				.string()
				.min(1)
				.max(1_000_000)
				.describe('The most recent part of Client.txt, up to 1,000,000 characters.')
		},
		({ client_log }) => gameState(readClientLog(client_log))
	)
	addTool(
		mcp,
		'get_game_config',
		'Summarize pasted poe2_production_Config.ini display, input, gateway and language settings. Other settings are counted, not returned.',
		{ config: z.string().min(1).max(200_000).describe('Text of poe2_production_Config.ini.') },
		({ config }) => readGameConfig(config)
	)
}
