import { and, type createDb, eq, gt, inArray } from '@vaalglass/db'
import { tradeQuotes } from '@vaalglass/db/schema'
import { rewards } from './runeshape'

const QUOTE_AGE = 60 * 60_000
// Helpers search only names left out here, so a name stays out until enough players report it.
const MIN_REPORTS = 3
const known = new Set<string>(rewards)

/**
 * Trade prices that helpers share for runeshape rewards, in exalted orbs per unit. Null means no priced listings.
 * Each price is the median of the latest reports of at least three players, so one wrong report cannot set it.
 */
export async function sharedQuotes(db: ReturnType<typeof createDb>, league: string, names: string[]) {
	const wanted = [...new Set(names)].filter(name => known.has(name))
	const found: Record<string, number | null> = {}
	if (!wanted.length) return found
	// Leave room for league and time under D1's bound parameter limit.
	while (wanted.length) {
		const rows = await db
			.select({ name: tradeQuotes.name, value: tradeQuotes.value })
			.from(tradeQuotes)
			.where(
				and(
					eq(tradeQuotes.league, league),
					inArray(tradeQuotes.name, wanted.splice(0, 90)),
					gt(tradeQuotes.observedAt, Date.now() - QUOTE_AGE)
				)
			)
		const reports = new Map<string, (number | null)[]>()
		for (const { name, value } of rows) {
			const values = reports.get(name)
			if (values) values.push(value)
			else reports.set(name, [value])
		}
		for (const [name, values] of reports) {
			if (values.length < MIN_REPORTS) continue
			// No listings sorts lowest, like a price of zero, so one report of no listings cannot hide a price either.
			values.sort((a, b) => (a ?? -1) - (b ?? -1))
			found[name] = values[Math.floor((values.length - 1) / 2)]
		}
	}
	return found
}
