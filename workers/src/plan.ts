// A gear plan: what to buy for each slot, with the searches to find it and what was bought. The Worker validates saves with
// it, and the web app imports it, so it must stay free of server-only imports.
import { z } from 'zod'
import { SLOTS } from './build/slots'
import { currencies } from './companion/market'
import { statuses } from './companion/price'
import { weightedShape } from './companion/weighted-search'

const text = (max: number) => z.string().trim().max(max)
const amount = z.number().nonnegative().max(1e9)
const bound = z.object({
	min: z.number().optional(),
	max: z.number().optional(),
	label: text(200).optional().describe('The stat in words, such as Maximum Life.')
})

const group = weightedShape.any_of.unwrap().element
const tradeStat = group.shape.stats.element.extend({ label: text(200).optional().describe('The stat in words.') })

/**
 * What a slot's trade search asks for. The web app regenerates the search from the active build and these
 * constraints with generate_weighted_trade_search. Other keys are kept as they are.
 */
export const planSearch = z.looseObject({
	status: z.enum(statuses).optional().describe('Listing status. Default available.'),
	max_price: amount.optional().describe("Most to pay, in the plan's currency."),
	category: text(40).optional().describe('Trade category, such as weapon.onesword.'),
	base: text(100).optional(),
	max_level: z.number().int().min(1).max(100).optional(),
	stats: z.record(text(100), bound).optional().describe('Bounds by trade stat ID, such as explicit.stat_3299347043.'),
	any_of: z
		.array(group.extend({ stats: z.array(tradeStat).min(1).max(20) }))
		.max(5)
		.optional()
		.describe('Groups where at least count stats must match, such as life leech as an implicit or an explicit.'),
	equipment: weightedShape.equipment.unwrap().optional().describe('Bounds on item properties, such as physical_dps.'),
	exclude_corrupted: z.boolean().optional().describe('Leave out corrupted and mirrored items.'),
	weights: weightedShape.weights
		.unwrap()
		.optional()
		.describe('PoB goals and their weights for the search. Default CombinedDPS 1 and TotalEHP 0.5.'),
	derived: z
		.array(
			z.object({
				constraint: text(60).describe('Such as minimum_bonuses.dexterity or maximum_requirements.dex.'),
				value: z.number(),
				weapon_set: z.number().int().min(1).max(3),
				reason: text(500)
			})
		)
		.max(30)
		.optional()
		.describe('What the last regenerated search added to keep the build working, with the reason. Output only.')
})

export const planSlot = z.object({
	slot: z.enum(SLOTS),
	goal: text(500).describe('What this slot needs, in words.'),
	target: text(10_000).optional().describe('A unique name or a full item text.'),
	search: planSearch.default({}),
	trade_url: z
		.httpUrl()
		.max(8000)
		.refine(url => url.startsWith('https://www.pathofexile.com/trade2/'), 'Use an official trade search link.')
		.optional()
		.describe('The last generated search. The web app regenerates it.'),
	expected_price: amount.optional(),
	bought: z.boolean().default(false),
	spent: amount.optional(),
	bought_item: text(10_000).optional().describe('The text of the item that was bought.'),
	notes: text(2000).optional()
})

export const planDocument = z.object({
	name: text(100).min(1),
	league: text(80).min(1),
	currency: z.enum(currencies).default('exalted'),
	budget: amount.optional(),
	build_id: z.uuid().optional().describe('A saved build of the same account.'),
	reference: z.object({ label: text(200).min(1), url: z.httpUrl().max(2000) }).optional(),
	notes: text(5000).optional(),
	slots: z.array(planSlot).max(40)
})

export type PlanSearch = z.infer<typeof planSearch>
export type PlanSlot = z.infer<typeof planSlot>
export type PlanDocument = z.infer<typeof planDocument>
