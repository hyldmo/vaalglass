import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { parseBuild } from '../build'
import { MAX_CONTENT_CHARS } from '../build/codec'
import { addTool } from '../tools'
import { publicProcedure, t } from '../trpc'
import { compareUpgrade, exchangeHour, leagues, marketPrices, priceHistory, upgradePrices, valueBuild } from './economy'
import { gameState, readClientLog, readGameConfig } from './game'
import { categories, currencies } from './market'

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
async function upgrade(input: z.output<z.ZodObject<typeof upgradeArgs>>) {
	const [baseline, candidate] = await Promise.all([parseBuild(input.baseline), parseBuild(input.candidate)])
	return compareUpgrade(baseline, candidate, input.league, input.currency, input.cost)
}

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
	value: publicProcedure
		.input(z.object({ league, currency, build }))
		.mutation(async ({ input }) => valueBuild(await parseBuild(input.build), input.league, input.currency)),
	upgrade: publicProcedure.input(z.object(upgradeArgs)).mutation(({ input }) => upgrade(input))
})

export function register(mcp: McpServer) {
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
		'Exchange prices by league and category from poe.ninja, with volume and 7-day change. Seller listings are unavailable.',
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
		'Estimate prices for exchange goods and matched unique variants. Lists unpriced items.',
		{ build, league, currency },
		async input => valueBuild(await parseBuild(input.build), input.league, input.currency)
	)
	addTool(
		mcp,
		'compare_upgrade_value',
		'Estimate improvement per currency, using saved stats. For a fresh calculation use the browser Market page.',
		upgradeArgs,
		input => upgrade(input)
	)
	addTool(
		mcp,
		'get_live_game_state',
		'Read a pasted Client.txt excerpt: character, level, area, deaths, AFK and gateway. Chat, addresses and raw lines are dropped.',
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
