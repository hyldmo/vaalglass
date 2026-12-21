import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { fits, readDrop, tryDrop, tryDrops } from '../../../src/mapping/loot'
import { statSources } from '../../../src/mapping/sources'
import { parseBuild, SLOTS } from '../build'
import { calculationShape, engineOptions } from '../combat/service'
import type { Calculator } from '../engine'
import { addTool } from '../tools'
import { upgradePrices } from './economy'
import { currencies } from './market'
import { registerWeightedSearch } from './weighted'

const league = z.string().trim().min(1).max(80)
const currency = z.enum(currencies).default('exalted')
const budget = z.number().positive()
const goal = z.enum(['CombinedDPS', 'FullDPS', 'TotalEHP'])
const slot = z.enum(SLOTS)
const itemText = z.string().trim().min(1).max(20000)

export function registerEquipment(mcp: McpServer, build: z.ZodType<string>, calculate: Calculator) {
	const shape = { ...calculationShape, build }
	registerWeightedSearch(mcp, build, calculate)
	addTool(
		mcp,
		'try_item',
		'Check a copied English item for possible slots, or choose a slot to compare with PoB2: damage, defences, skill cost and recovery, blockers on every weapon set that uses the item, and unsupported lines. Pass up to 20 items for one slot to rank them in one calculation. Each result has edits for export_pob. Leaves the build unchanged.',
		{
			...shape,
			text: z
				.union([itemText, z.array(itemText).min(1).max(20)])
				.describe('One copied item, or a list of copied items to rank in one slot.'),
			slot: slot.optional()
		},
		async input => {
			const player = await parseBuild(input.build)
			if (Array.isArray(input.text)) {
				if (!input.slot) throw new Error('Choose a slot to compare several items.')
				const ranked = await tryDrops(
					{ build: player, texts: input.text, slot: input.slot, options: input },
					calculate
				)
				const [first] = ranked.flatMap(entry => ('error' in entry ? [] : [entry]))
				return {
					slot: input.slot,
					ranking:
						'Verdict first (upgrade, tradeoff, same, downgrade, blocked, unverified), then the CombinedDPS change on the first weapon set in weapon_sets. Errors come last.',
					results: ranked.map((entry, index) =>
						'error' in entry
							? {
									rank: index + 1,
									item: entry.text.split('\n').slice(2, 4).join(' · '),
									error: entry.error
								}
							: {
									rank: index + 1,
									item: `${entry.drop.name} · ${entry.drop.base}`,
									verdict: entry.verdict,
									verified: entry.verified,
									gains: entry.gains,
									losses: entry.losses,
									blockers: entry.blockers,
									changes: entry.rows.filter(row => row.difference),
									weapon_sets: entry.weapon_sets.map(check =>
										'error' in check
											? check
											: {
													weapon_set: check.weapon_set,
													skill: check.skill,
													gains: check.gains,
													losses: check.losses
												}
									),
									skipped: entry.skipped,
									unsupported: entry.unsupported,
									freed: entry.freed.map(item => item.slot),
									edits: entry.edits
								}
					),
					skill: first?.skill,
					weaponSet: first?.weaponSet,
					version: first?.version,
					assumptions: first?.assumptions,
					calculation_warnings: first?.calculation_warnings
				}
			}
			const drop = readDrop(input.text)
			if ('error' in drop) throw new Error(drop.error)
			if (!input.slot) return { drop, ...fits(drop, player) }
			const { source, candidate, ...result } = await tryDrop(
				{ build: player, text: input.text, slot: input.slot, options: input },
				calculate
			)
			return { ...result, active: candidate.active, candidate_xml: candidate.xml }
		}
	)
	addTool(
		mcp,
		'get_build_stat_sources',
		'Explain where each weapon set’s Strength, Dexterity, Intelligence and resistances come from in PoB2: character base, passives, attribute travel nodes by node id, each equipped slot and its runes. Lists what sets each attribute requirement, with multipliers such as Giant’s Blood, and marks sources on one weapon set only. When a set misses a requirement, suggests the fewest attribute travel-node changes, confirmed in PoB2 on every set, as export_pob edits. For catalog modifier search, use find_stat_sources.',
		{ build, configuration: calculationShape.configuration, clean: calculationShape.clean },
		async input => statSources({ build: await parseBuild(input.build), options: input }, calculate)
	)
	addTool(
		mcp,
		'find_upgrades',
		'PoB2 Market upgrade search. Try modeled unique items under budget on the selected build. Returns zero-based swap indices into items and reports skipped probes. Prices are estimates.',
		{
			...shape,
			league: league.optional(),
			currency,
			budget,
			goal: goal.default('CombinedDPS'),
			keepLife: z.boolean().default(true),
			keepResists: z.boolean().default(true),
			noLifeCost: z.boolean().default(false),
			combine: z.boolean().default(false)
		},
		async input => {
			const player = await parseBuild(input.build)
			const { items: market, ...prices } = await upgradePrices(input.league, input.currency)
			const items = market.filter(item => item.price <= input.budget)
			if (!items.length) throw new Error('No modeled uniques priced within this budget.')
			const { budget, goal, keepLife, keepResists, noLifeCost, combine } = input
			const [result] = await calculate([
				{
					...engineOptions(player, input),
					upgrades: { items, budget, goal, keepLife, keepResists, noLifeCost, combine }
				}
			])
			if (!(result.upgrades && result.stats[goal]))
				throw new Error('Calculator did not supply upgrade results or baseline for this goal.')
			const { upgrades, stats, version, weaponSet, skill, assumptions, unsupported } = result
			const indices = new Set([...upgrades.singles, ...upgrades.plans].flatMap(plan => Object.values(plan.swaps)))
			return {
				...prices,
				...upgrades,
				items: Object.fromEntries([...indices].map(index => [index, items[index]])),
				baseline: stats[goal],
				goal,
				skill,
				weaponSet,
				version,
				assumptions,
				unsupported
			}
		}
	)
}
