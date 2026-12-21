import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { z } from 'zod'
import type { Calculator } from '../engine'
import { addTool } from '../tools'
import { weightedSearch, weightedShape } from './weighted-search'

export function registerWeightedSearch(mcp: McpServer, build: z.ZodType<string>, calculate: Calculator) {
	addTool(
		mcp,
		'generate_weighted_trade_search',
		'Run PoB2 TradeQueryGenerator against a specific build, skill and equipped slot. By default it protects the build: it calculates each weapon set with the slot empty and derives the attribute and resistance bonuses and the raw requirement limits the new item needs. Accepts listing status, stat bounds and any-of groups by trade stat id or text, equipment filters and a corrupted item exclusion. Returns a link only, never contacts GGG. Recalculate any actual substitution before buying.',
		{ ...weightedShape, build },
		input => weightedSearch(input, calculate)
	)
}
