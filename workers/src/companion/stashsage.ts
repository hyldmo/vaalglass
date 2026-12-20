// The Worker asks StashSage for listings like a copied rare item, with the Vaalglass key. Every Worker instance shares
// one cache and one request budget through D1, and the copied text is never stored or logged.
import { z } from 'zod'
import type { Listing, Mod } from './price'

const STASHSAGE = 'https://stashsage-serve.fly.dev'
// StashSage allows 30 predictions per 60 seconds per key.
const LIMIT = 30
const WINDOW = 60_000
const HOUR = 3_600_000
// A claim older than this was abandoned, so another check may take it over.
const CLAIM = 30_000
// shortcut: keeps at most 200 listings so a check fits in one D1 row. Page through StashSage if it sends more.
const ROWS = 200

export type League = { id: string; label: string; trade: string }
export type Answer = { asOf: string | null; estimate?: number; listings: Listing[]; mods?: Mod[]; error?: string }

const request = (key: string, path: string, body?: object) =>
	fetch(`${STASHSAGE}${path}`, {
		method: body ? 'POST' : 'GET',
		headers: { 'X-API-Key': key, 'Content-Type': 'application/json' },
		body: body && JSON.stringify(body),
		redirect: 'manual',
		signal: AbortSignal.timeout(20_000)
	}).catch(() => null)

/** A provider failure as text for the player. A refused key is StashSage's answer, never a Vaalglass sign-out. */
async function failure(response: Response | null) {
	if (!response) return 'StashSage did not answer in time.'
	if (response.status === 401) return 'StashSage refused the Vaalglass key.'
	const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null
	const code = body?.error?.code
	if (code === 'invalid_league') return 'StashSage no longer prices this league.'
	if (code === 'bad_request') return 'StashSage could not read this item.'
	if (code === 'no_model') return 'StashSage has no prices for this item class yet.'
	return `StashSage answered ${response.status}.`
}

const leaguesSchema = z.object({ leagues: z.array(z.object({ id: z.string(), label: z.string() })) })
let installed: { at: number; leagues: z.infer<typeof leaguesSchema>['leagues'] } | undefined

/**
 * The league StashSage prices that poe.ninja also lists as active, when exactly one does. Neither the game log nor the
 * item text names the player's league. Text explains why no league fits.
 */
export async function resolveLeague(key: string, active: { id: string; name: string }[]): Promise<League | string> {
	if (!installed || Date.now() - installed.at > HOUR) {
		const response = await request(key, '/leagues')
		const parsed = leaguesSchema.safeParse(response?.ok && (await response.json().catch(() => null)))
		if (!parsed.success) return response?.ok ? 'StashSage sent leagues Vaalglass cannot read.' : failure(response)
		installed = { at: Date.now(), leagues: parsed.data.leagues }
	}
	const matches = installed.leagues.flatMap(({ id, label }) => {
		const found = active.find(league =>
			[league.id, league.name].some(name => [id, label].some(own => own.toLowerCase() === name.toLowerCase()))
		)
		return found ? [{ id, label, trade: found.name }] : []
	})
	if (matches.length === 1) return matches[0]
	if (!matches.length) return 'StashSage has no prices for a current league yet.'
	return `StashSage prices several current leagues (${matches.map(league => league.label).join(', ')}). Vaalglass cannot tell which one you play.`
}

const modSchema = z.object({ pattern: z.string(), value: z.number(), display: z.string() })
const rowSchema = z.object({
	item_name: z.string(),
	base_type: z.string().optional(),
	base_category: z.string().optional(),
	price_exalts: z.number().nullable(),
	mods: z.array(z.unknown()).optional(),
	dps: z.record(z.string(), z.unknown()).optional()
})
const envelope = z.object({
	league: z.object({ id: z.string(), defaulted: z.boolean() }),
	release: z.object({ training_data_as_of: z.string().nullish() }).nullish(),
	xgb: z.object({ predictions: z.object({ xgb: z.number().nullish() }).nullish() }).nullish(),
	target_item: z.object({ mods: z.array(z.unknown()).nullish() }).nullish(),
	knn: z.object({ neighbors: z.array(z.unknown()) })
})

// shortcut: the hosted keys are undocumented. Reads only a physical DPS key, such as dps_physical, and never total DPS.
function physical(dps: Record<string, unknown> | undefined) {
	const found = Object.entries(dps ?? {}).find(([key]) => /^(dps_?phys(ical)?|p(hys(ical)?)?_?dps)$/i.test(key))?.[1]
	return typeof found === 'number' && Number.isFinite(found) ? found : undefined
}

// shortcut: drops a roll without a numeric value, so that stat reads as zero for its listing.
const readMods = (list: unknown[]) => list.flatMap(mod => modSchema.safeParse(mod).data ?? [])

/** The usable part of a StashSage answer, or text explaining why there is none. */
function readAnswer(json: unknown, league: string): Answer | string {
	const parsed = envelope.safeParse(json)
	if (!parsed.success) return 'StashSage sent an answer Vaalglass cannot read.'
	const { league: answered, release, xgb, target_item, knn } = parsed.data
	if (answered.id !== league || answered.defaulted) return 'StashSage answered for another league.'
	const asOf = release?.training_data_as_of
	const estimate = xgb?.predictions?.xgb
	const seen = new Set<string>()
	const listings = knn.neighbors.flatMap(entry => {
		const row = rowSchema.safeParse(entry).data
		if (!row) return []
		const price = row.price_exalts
		const listing: Listing = {
			name: row.item_name,
			base: row.base_type,
			category: row.base_category,
			price: price !== null && Number.isFinite(price) && price > 0 ? price : null,
			pdps: physical(row.dps),
			mods: row.mods && readMods(row.mods)
		}
		// The same listing twice counts once.
		const rolls = listing.mods?.map(mod => [mod.pattern.toLowerCase(), mod.value]).sort()
		const key = JSON.stringify([listing.name, listing.base, listing.price, listing.pdps, rolls])
		if (seen.has(key)) return []
		seen.add(key)
		return [listing]
	})
	return {
		asOf: asOf && !Number.isNaN(Date.parse(asOf)) ? asOf : null,
		estimate: estimate && Number.isFinite(estimate) && estimate > 0 ? estimate : undefined,
		mods: target_item?.mods ? readMods(target_item.mods) : undefined,
		listings: listings.slice(0, ROWS)
	}
}

/**
 * Asks StashSage for listings like the copied item. The cache comes first, so a cached item works during a cooldown.
 * Otherwise one D1 transaction claims the item and reserves a prediction while the key has capacity. Duplicate checks
 * wait for the claimed answer. Failures are not cached and are not retried.
 */
export async function comparables(db: D1Database, key: string, league: League, text: string): Promise<Answer> {
	const now = Date.now()
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
	const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
	const claim = crypto.randomUUID()
	const read = db
		.prepare('SELECT result, claim FROM price_cache WHERE league = ?1 AND hash = ?2')
		.bind(league.id, hash)
	const results = await db.batch<{ result: string | null; claim: string | null }>([
		db.prepare('DELETE FROM price_cache WHERE expires_at < ?1').bind(now),
		db.prepare('DELETE FROM price_calls WHERE at < ?1 AND until < ?2').bind(now - WINDOW, now),
		db
			.prepare(
				`INSERT INTO price_calls (claim, at, until) SELECT ?1, ?2, ?2
				WHERE NOT EXISTS (SELECT 1 FROM price_cache WHERE league = ?3 AND hash = ?4)
				AND NOT EXISTS (SELECT 1 FROM price_calls WHERE until > ?2)
				AND (SELECT count(*) FROM price_calls WHERE at > ?2 - ?5) < ?6`
			)
			.bind(claim, now, league.id, hash, WINDOW, LIMIT),
		db
			.prepare(
				`INSERT INTO price_cache (league, hash, claim, expires_at) SELECT ?1, ?2, ?3, ?4
				WHERE EXISTS (SELECT 1 FROM price_calls WHERE claim = ?3)`
			)
			.bind(league.id, hash, claim, now + CLAIM),
		read
	])
	const row = results.at(-1)?.results[0]
	if (row?.result) return JSON.parse(row.result)
	if (row && row.claim !== claim) {
		// Another check is asking StashSage for this item. Its answer is shared.
		for (const deadline = now + CLAIM; Date.now() < deadline; ) {
			await new Promise(resolve => setTimeout(resolve, 500))
			const next = await read.first<{ result: string | null; claim: string | null }>()
			if (next?.result) return JSON.parse(next.result)
			if (next?.claim !== row.claim) break
		}
		return { asOf: null, listings: [], error: 'StashSage did not answer an identical check. Try again.' }
	}
	if (!row) {
		// A cooldown from a 429 ends at its time. A full window frees up when its oldest prediction leaves it.
		const limits = await db
			.prepare('SELECT max(until) AS until, min(CASE WHEN at > ?1 - ?2 THEN at END) AS at FROM price_calls')
			.bind(now, WINDOW)
			.first<{ until: number | null; at: number | null }>()
		const free = (limits?.until ?? 0) > now ? (limits?.until ?? now) : (limits?.at ?? now) + WINDOW
		return {
			asOf: null,
			listings: [],
			error: `StashSage is busy. Try again in ${Math.ceil((free - now) / 1000)} s.`
		}
	}

	const release = async (error: string): Promise<Answer> => {
		await db
			.prepare('DELETE FROM price_cache WHERE league = ?1 AND hash = ?2 AND claim = ?3')
			.bind(league.id, hash, claim)
			.run()
		return { asOf: null, listings: [], error }
	}
	const response = await request(key, '/predict', { item_text: text, league: league.id, source: 'vaalglass' })
	if (response?.status === 429) {
		const body = (await response.json().catch(() => null)) as {
			error?: { details?: { retry_after_seconds?: number } }
		} | null
		const wait = Number(response.headers.get('Retry-After')) || body?.error?.details?.retry_after_seconds || 60
		await db
			.prepare('UPDATE price_calls SET until = ?1 WHERE claim = ?2')
			.bind(now + wait * 1000, claim)
			.run()
		return release(`StashSage is busy. Try again in ${Math.ceil(wait)} s.`)
	}
	if (!response?.ok) return release(await failure(response))
	const answer = readAnswer(await response.json().catch(() => null), league.id)
	if (typeof answer === 'string') return release(answer)
	// Only the claim's owner writes, so an answer that arrives after its claim expired is dropped.
	await db
		.prepare(
			'UPDATE price_cache SET result = ?1, claim = NULL, expires_at = ?2 WHERE league = ?3 AND hash = ?4 AND claim = ?5'
		)
		.bind(JSON.stringify(answer), Date.now() + HOUR, league.id, hash, claim)
		.run()
	return answer
}
