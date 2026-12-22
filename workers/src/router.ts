import { TRPCError } from '@trpc/server'
import { and, type createDb, desc, eq, like, ne, sql } from '@vaalglass/db'
import {
	buildDrafts,
	buildPlans,
	gameStates,
	itemChecks,
	savedBuildParts,
	savedBuilds,
	savedFilters,
	session,
	tradeQuotes
} from '@vaalglass/db/schema'
import { z } from 'zod'
import * as build from './build'
import { decodeContent, encodeCode, MAX_CONTENT_CHARS } from './build/codec'
import { load } from './build/model'
import { parseNative } from './build/native'
import * as catalog from './catalog'
import * as combat from './combat'
import * as companion from './companion'
import { leagues } from './companion/economy'
import { syncedRuns } from './companion/game'
import { type Check, normal, readItem } from './companion/price'
import { rewards } from './companion/runeshape'
import { comparables, resolveLeague } from './companion/stashsage'
import { validateFilter } from './filter'
import { type PlanDocument, planDocument } from './plan'
import * as rules from './rules'
import * as status from './status'
import { applyTheme, themeArguments } from './themes'
import { protectedProcedure, publicProcedure, t } from './trpc'

const savedId = z.object({ id: z.uuid() })
export const savedVersion = z
	.string()
	.regex(/^[1-9]\d*$/)
	.refine(value => Number.isSafeInteger(Number(value)))
const savedBuild = { id: z.uuid().optional(), version: savedVersion.optional(), name: z.string().trim().min(1) }
const removeSaved = savedId.extend({ version: savedVersion.optional() })
const conflict = () =>
	new TRPCError({
		code: 'CONFLICT',
		message: 'This file changed or its version is missing. Reopen it before saving or deleting.'
	})
const nextVersion = ({ id, version }: { id?: string; version?: string }) => {
	if (!id && version) throw new TRPCError({ code: 'BAD_REQUEST', message: 'A version requires a file ID.' })
	return Math.max(Date.now(), Number(version ?? 0) + 1)
}
const draftXml = z.string().max(MAX_CONTENT_CHARS).optional()
// One D1 value holds at most 2,000,000 bytes.
const MAX_VALUE_CHARS = 1_900_000
// D1 rejects values over 2,000,000 bytes, so large share codes are stored in parts.
const PART_CHARS = 1_500_000
// Every account shares one database, so one account must not fill it.
const MAX_SAVED = 100
const MAX_ACCOUNT_CHARS = 50_000_000
const MAX_PLAN_CHARS = 200_000

type Db = ReturnType<typeof createDb>

/** Refuses a save that would take the account past its limits. `id` is the row it replaces, if any. */
async function checkSpace(db: Db, userId: string, kind: 'filters' | 'builds' | 'plans', id: string, chars: number) {
	const [[filters], [builds], [plans]] = await Promise.all([
		db
			.select({ rows: sql<number>`count(*)`, chars: sql<number>`coalesce(sum(length(${savedFilters.text})), 0)` })
			.from(savedFilters)
			.where(and(eq(savedFilters.userId, userId), ne(savedFilters.id, id))),
		db
			.select({
				rows: sql<number>`count(distinct ${savedBuilds.id})`,
				chars: sql<number>`coalesce(sum(length(${savedBuildParts.code})), 0)`
			})
			.from(savedBuildParts)
			.innerJoin(savedBuilds, eq(savedBuilds.id, savedBuildParts.buildId))
			.where(and(eq(savedBuilds.userId, userId), ne(savedBuilds.id, id))),
		db
			.select({ rows: sql<number>`count(*)`, chars: sql<number>`coalesce(sum(length(${buildPlans.plan})), 0)` })
			.from(buildPlans)
			.where(and(eq(buildPlans.userId, userId), ne(buildPlans.id, id)))
	])
	if (
		{ filters, builds, plans }[kind].rows >= MAX_SAVED ||
		filters.chars + builds.chars + plans.chars + chars > MAX_ACCOUNT_CHARS
	)
		throw new TRPCError({
			code: 'BAD_REQUEST',
			message: 'Your account is full. It holds 100 filters, 100 builds and 100 plans, 50 MB in total.'
		})
}

async function getFilter(db: Db, userId: string, id: string) {
	const [saved] = await db
		.select({ name: savedFilters.name, text: savedFilters.text, version: savedFilters.createdAt })
		.from(savedFilters)
		.where(and(eq(savedFilters.id, id), eq(savedFilters.userId, userId)))
	if (!saved) throw new TRPCError({ code: 'NOT_FOUND' })
	return { ...saved, version: String(saved.version) }
}

async function getBuild(db: Db, userId: string, id: string) {
	const parts = await db
		.select({ name: savedBuilds.name, code: savedBuildParts.code, version: savedBuilds.updatedAt })
		.from(savedBuilds)
		.innerJoin(savedBuildParts, eq(savedBuildParts.buildId, savedBuilds.id))
		.where(and(eq(savedBuilds.id, id), eq(savedBuilds.userId, userId)))
		.orderBy(savedBuildParts.part)
	if (!parts.length) throw new TRPCError({ code: 'NOT_FOUND' })
	const code = parts.map(({ code }) => code).join('')
	return {
		name: parts[0].name,
		version: String(parts[0].version),
		xml: await decodeContent(code, { preserveBOM: true })
	}
}

async function currentFile(db: Db, userId: string, kind: 'filters' | 'builds' | 'plans', id: string, version?: string) {
	const table = kind === 'filters' ? savedFilters : kind === 'builds' ? savedBuilds : buildPlans
	const stamp =
		kind === 'filters' ? savedFilters.createdAt : kind === 'builds' ? savedBuilds.updatedAt : buildPlans.updatedAt
	const owned = and(eq(table.id, id), eq(table.userId, userId))
	const [row] = await db.select({ version: stamp }).from(table).where(owned)
	if (!row) throw new TRPCError({ code: 'NOT_FOUND' })
	if (String(row.version) !== version) throw conflict()
	return and(owned, eq(stamp, row.version))
}

// The Vaalglass Helper sends this User-Agent when it signs in, so its sessions can be listed and revoked.
const helperSessions = (userId: string) => and(eq(session.userId, userId), like(session.userAgent, 'VaalglassHelper/%'))

// The gameState and readGameConfig summaries the helper sends, capped. Unknown keys are dropped, so no raw lines get stored.
const count = z.number().int().nonnegative()
const label = z.string().max(100)
const stamp = z.string().max(32)
const settings = z.record(z.string().max(100), z.string().max(48)).refine(group => Object.keys(group).length <= 500)
const gameReport = z.object({
	game: z
		.object({
			// Helpers older than the respawn check send no list. They then show no character until they update.
			characters: z
				.array(z.object({ name: label, class: label, level: count, deaths: count }))
				.max(20)
				.default([]),
			area: z.object({ name: label, level: count.nullable(), entered_at: stamp }).nullable(),
			afk: z.boolean().nullable(),
			gateway: label.nullable(),
			last_event_at: stamp.nullable(),
			lines_read: count,
			events_recognized: count,
			// Helpers older than map runs send none, and their rows parse without it.
			runs: z
				.array(
					z.object({
						code: label,
						name: label.nullable(),
						level: count,
						started_at: stamp,
						ended_at: stamp.nullable(),
						seconds: count,
						entries: count,
						deaths: z.array(z.object({ name: label, count })).max(20)
					})
				)
				.max(syncedRuns)
				.optional()
		})
		.nullable(),
	config: z
		.object({
			gateway: label.nullable(),
			language: label.nullable(),
			display: settings,
			input: settings,
			omitted: count
		})
		.nullable()
})

// Trade prices that helpers share for runeshape rewards, in exalted orbs per unit. Null means no priced listings.
const quoteReport = z.object({
	league: z.string().trim().min(1).max(80),
	quotes: z
		.array(z.object({ name: z.enum(rewards), value: z.number().positive().max(1e9).nullable() }))
		.min(1)
		.max(20)
})

// What a helper found on the trade site for its owner's rare item: how many items are at least as good, and the cheapest
// of them with asks in exalted orbs. The listings stay on the owner's check and carry no seller.
const figure = z.number().min(0).max(1e9).optional()
const reportedListings = z.array(
	z.object({
		name: z.string().max(200),
		base: z.string().max(100).optional(),
		category: z.string().max(100).optional(),
		price: z.number().positive().max(1e12).nullable(),
		pdps: figure,
		edps: figure,
		ar: figure,
		ev: figure,
		es: figure,
		mods: z
			.array(z.object({ pattern: z.string().max(300), value: z.number(), display: z.string().max(300) }))
			.max(60)
			.optional()
	})
)
const liveReport = z.object({
	league: z.string().trim().min(1).max(80),
	total: z.number().int().min(0).max(1e9),
	listings: reportedListings.max(10)
})
// What StashSage's models on the player's PC say: an estimate, and the most similar listings of their dated snapshot.
const modelReport = z.object({
	league: z.string().trim().min(1).max(80),
	asOf: z.iso.datetime(),
	estimate: z.number().min(0).max(1e12),
	listings: reportedListings.max(50)
})

export const appRouter = t.router({
	build: build.router,
	catalog: catalog.router,
	combat: combat.router,
	companion: companion.router,
	rules: rules.router,
	status: status.router,
	account: t.router({
		session: publicProcedure.query(async ({ ctx }) => ({
			user: await ctx.getUser(),
			passwordSignInAvailable: ctx.passwordSignInAvailable,
			steamSignInAvailable: ctx.steamSignInAvailable
		}))
	}),
	filter: t.router({
		preview: publicProcedure.input(themeArguments).mutation(async ({ ctx, input }) => {
			try {
				const text = await ctx.upstream.resolve(input.filter_source)
				const result = await applyTheme(text, input)
				return {
					...result,
					validation: validateFilter(result.patched_text, input.console_safe)
				}
			} catch (cause) {
				// biome-ignore lint/style/useErrorCause: TRPCError accepts its cause in the first argument.
				throw new TRPCError({
					code: 'BAD_REQUEST',
					message: cause instanceof Error ? cause.message : 'Could not build the filter.',
					cause
				})
			}
		})
	}),
	saved: t.router({
		list: protectedProcedure.query(({ ctx }) =>
			ctx.db
				.select({
					id: savedFilters.id,
					name: savedFilters.name,
					version: sql<string>`cast(${savedFilters.createdAt} as text)`
				})
				.from(savedFilters)
				.where(eq(savedFilters.userId, ctx.user.id))
				.orderBy(desc(savedFilters.createdAt))
		),
		save: protectedProcedure
			.input(
				z.object({
					...savedBuild,
					text: z.string().min(1).max(MAX_VALUE_CHARS)
				})
			)
			.mutation(async ({ ctx, input }) => {
				const id = input.id ?? crypto.randomUUID()
				await checkSpace(ctx.db, ctx.user.id, 'filters', id, input.text.length)
				// createdAt is the version helper.files lists, so replacing the text renews it.
				const row = { name: input.name, text: input.text, createdAt: nextVersion(input) }
				if (input.id) {
					const current = await currentFile(ctx.db, ctx.user.id, 'filters', id, input.version)
					const [updated] = await ctx.db
						.update(savedFilters)
						.set(row)
						.where(current)
						.returning({ id: savedFilters.id })
					if (!updated) throw conflict()
				} else await ctx.db.insert(savedFilters).values({ ...row, id, userId: ctx.user.id })
				return { id, version: String(row.createdAt) }
			}),
		get: protectedProcedure.input(savedId).query(({ ctx, input }) => getFilter(ctx.db, ctx.user.id, input.id)),
		remove: protectedProcedure.input(removeSaved).mutation(async ({ ctx, input }) => {
			const current = await currentFile(ctx.db, ctx.user.id, 'filters', input.id, input.version)
			const [deleted] = await ctx.db.delete(savedFilters).where(current).returning({ id: savedFilters.id })
			if (!deleted) throw conflict()
			return deleted
		})
	}),
	savedBuilds: t.router({
		list: protectedProcedure.query(({ ctx }) =>
			ctx.db
				.select({
					id: savedBuilds.id,
					name: savedBuilds.name,
					version: sql<string>`cast(${savedBuilds.updatedAt} as text)`
				})
				.from(savedBuilds)
				.where(eq(savedBuilds.userId, ctx.user.id))
				.orderBy(desc(savedBuilds.updatedAt))
		),
		get: protectedProcedure.input(savedId).query(({ ctx, input }) => getBuild(ctx.db, ctx.user.id, input.id)),
		save: protectedProcedure
			// The helper sends in-game Build Planner files as `planner`, and the server stores them as PoB XML.
			.input(
				z.union([
					z.object({ ...savedBuild, xml: z.string() }),
					z.object({ ...savedBuild, planner: z.string() })
				])
			)
			.mutation(async ({ ctx, input }) => {
				const ids = 'planner' in input ? await build.nativeIds(ctx.env) : null
				// Without the catalog every passive drops out of the copy. A 503 makes the helper try again later.
				if ('planner' in input && !ids)
					throw new TRPCError({
						code: 'SERVICE_UNAVAILABLE',
						message: 'The passive tree is not available. Try again later.'
					})
				let xml: string
				try {
					xml = 'planner' in input ? parseNative(input.planner, ids).xml : input.xml
					load(xml)
				} catch (cause) {
					if (!(cause instanceof build.BuildError)) throw cause
					// biome-ignore lint/style/useErrorCause: TRPCError accepts its cause in the first argument.
					throw new TRPCError({ code: 'BAD_REQUEST', message: cause.message, cause })
				}
				const id = input.id ?? crypto.randomUUID()
				const code = await encodeCode(xml)
				await checkSpace(ctx.db, ctx.user.id, 'builds', id, code.length)
				const meta = { name: input.name, updatedAt: nextVersion(input) }
				const parts = Array.from({ length: Math.ceil(code.length / PART_CHARS) }, (_, part) => ({
					buildId: id,
					part,
					code: code.slice(part * PART_CHARS, (part + 1) * PART_CHARS)
				}))
				const db = ctx.db
				if (input.id) {
					const current = await currentFile(db, ctx.user.id, 'builds', id, input.version)
					// Guard every part against the old version in the same transaction. Advance the version last.
					const result = await db.batch([
						db
							.delete(savedBuildParts)
							.where(
								eq(
									savedBuildParts.buildId,
									db.select({ id: savedBuilds.id }).from(savedBuilds).where(current)
								)
							),
						...parts.map(({ part, code }) =>
							db.insert(savedBuildParts).select(
								db
									.select({
										buildId: savedBuilds.id,
										part: sql<number>`${part}`.as('part'),
										code: sql<string>`${code}`.as('code')
									})
									.from(savedBuilds)
									.where(current)
							)
						),
						db.update(savedBuilds).set(meta).where(current).returning({ id: savedBuilds.id })
					])
					const updated = result.at(-1)
					if (!(Array.isArray(updated) && updated.length)) throw conflict()
				} else {
					await db.batch([
						db.insert(savedBuilds).values({ ...meta, id, userId: ctx.user.id }),
						...parts.map(part => db.insert(savedBuildParts).values(part))
					])
				}
				// The same version helper.files lists, so the helper skips downloading what it just uploaded.
				return { id, version: String(meta.updatedAt) }
			}),
		draft: protectedProcedure.query(async ({ ctx }) => {
			const [row] = await ctx.db.select().from(buildDrafts).where(eq(buildDrafts.userId, ctx.user.id))
			if (!row) return null
			const draft: { build?: string; baseline?: string; revision?: string; dirty?: boolean; updatedAt: number } =
				JSON.parse(row.draft)
			const decode = (code?: string) => (code ? decodeContent(code, { preserveBOM: true }) : undefined)
			// `version` is what saveDraft takes as `base`.
			const version = row.updatedAt
			return { ...draft, build: await decode(draft.build), baseline: await decode(draft.baseline), version }
		}),
		saveDraft: protectedProcedure
			.input(
				z.object({
					build: draftXml,
					baseline: draftXml,
					revision: z.string().max(100).optional(),
					dirty: z.boolean().optional(),
					updatedAt: z.number().int().nonnegative(),
					// The version of the account copy these edits start from, or null when the account had none.
					base: z.number().int().nullable()
				})
			)
			.mutation(async ({ ctx, input: { base, ...input } }) => {
				const encode = (xml?: string) => (xml ? encodeCode(xml) : undefined)
				const draft = JSON.stringify({
					...input,
					build: await encode(input.build),
					baseline: await encode(input.baseline)
				})
				// shortcut: one row holds the draft, so very large builds stay on the device; split it into parts like savedBuildParts if players hit this.
				if (draft.length > MAX_VALUE_CHARS)
					throw new TRPCError({
						code: 'BAD_REQUEST',
						message: 'This build is too large to keep on your account.'
					})
				const row = { draft, updatedAt: Math.max(Date.now(), (base ?? 0) + 1) }
				// Only edits that start from the stored copy replace it, so a tab left open cannot undo newer work.
				const [saved] = await ctx.db
					.insert(buildDrafts)
					.values({ userId: ctx.user.id, ...row })
					.onConflictDoUpdate({
						target: buildDrafts.userId,
						set: row,
						setWhere: base === null ? sql`false` : eq(buildDrafts.updatedAt, base)
					})
					.returning({ version: buildDrafts.updatedAt })
				if (!saved)
					throw new TRPCError({ code: 'CONFLICT', message: 'Changed on another computer. Reload to get it.' })
				return { version: saved.version }
			}),
		remove: protectedProcedure.input(removeSaved).mutation(async ({ ctx, input }) => {
			const current = await currentFile(ctx.db, ctx.user.id, 'builds', input.id, input.version)
			const [deleted] = await ctx.db.delete(savedBuilds).where(current).returning({ id: savedBuilds.id })
			if (!deleted) throw conflict()
			return deleted
		})
	}),
	plans: t.router({
		list: protectedProcedure.query(({ ctx }) =>
			ctx.db
				.select({
					id: buildPlans.id,
					name: buildPlans.name,
					version: sql<string>`cast(${buildPlans.updatedAt} as text)`,
					build_id: buildPlans.buildId
				})
				.from(buildPlans)
				.where(eq(buildPlans.userId, ctx.user.id))
				.orderBy(desc(buildPlans.updatedAt))
		),
		get: protectedProcedure.input(savedId).query(async ({ ctx, input }) => {
			const [row] = await ctx.db
				.select()
				.from(buildPlans)
				.where(and(eq(buildPlans.id, input.id), eq(buildPlans.userId, ctx.user.id)))
			if (!row) throw new TRPCError({ code: 'NOT_FOUND' })
			// The column holds the link, so deleting the build clears it.
			const plan: PlanDocument = { ...JSON.parse(row.plan), ...(row.buildId && { build_id: row.buildId }) }
			return { id: row.id, version: String(row.updatedAt), plan }
		}),
		save: protectedProcedure
			.input(z.object({ id: savedBuild.id, version: savedBuild.version, plan: planDocument }))
			.mutation(async ({ ctx, input }) => {
				const { build_id: buildId = null, ...plan } = input.plan
				const json = JSON.stringify(plan)
				if (json.length > MAX_PLAN_CHARS)
					throw new TRPCError({ code: 'BAD_REQUEST', message: 'This plan is too large. Shorten its texts.' })
				if (buildId) {
					const [owned] = await ctx.db
						.select({ id: savedBuilds.id })
						.from(savedBuilds)
						.where(and(eq(savedBuilds.id, buildId), eq(savedBuilds.userId, ctx.user.id)))
					if (!owned)
						throw new TRPCError({ code: 'NOT_FOUND', message: 'The linked build is not in your library.' })
				}
				const id = input.id ?? crypto.randomUUID()
				await checkSpace(ctx.db, ctx.user.id, 'plans', id, json.length)
				const row = { name: plan.name, plan: json, buildId, updatedAt: nextVersion(input) }
				if (input.id) {
					const current = await currentFile(ctx.db, ctx.user.id, 'plans', id, input.version)
					const [updated] = await ctx.db
						.update(buildPlans)
						.set(row)
						.where(current)
						.returning({ id: buildPlans.id })
					if (!updated) throw conflict()
				} else await ctx.db.insert(buildPlans).values({ ...row, id, userId: ctx.user.id })
				return { id, version: String(row.updatedAt) }
			}),
		remove: protectedProcedure.input(removeSaved).mutation(async ({ ctx, input }) => {
			const current = await currentFile(ctx.db, ctx.user.id, 'plans', input.id, input.version)
			const [deleted] = await ctx.db.delete(buildPlans).where(current).returning({ id: buildPlans.id })
			if (!deleted) throw conflict()
			return deleted
		})
	}),
	helper: t.router({
		files: protectedProcedure.query(async ({ ctx }) => {
			const [filters, builds] = await Promise.all([
				ctx.db
					.select({ id: savedFilters.id, name: savedFilters.name, version: savedFilters.createdAt })
					.from(savedFilters)
					.where(eq(savedFilters.userId, ctx.user.id)),
				ctx.db
					.select({ id: savedBuilds.id, name: savedBuilds.name, version: savedBuilds.updatedAt })
					.from(savedBuilds)
					.where(eq(savedBuilds.userId, ctx.user.id))
			])
			return [
				...filters.map(({ id, name, version }) => ({
					key: `filter:${id}`,
					folder: 'poe2' as const,
					name,
					version: String(version)
				})),
				...builds.map(({ id, name, version }) => ({
					key: `build:${id}`,
					folder: 'pob2' as const,
					name,
					version: String(version)
				}))
			]
		}),
		file: protectedProcedure
			.input(z.object({ key: z.string().regex(/^(filter|build):[0-9a-f-]{36}$/i) }))
			.query(async ({ ctx, input }) => {
				const [kind, id] = input.key.split(':')
				return {
					content:
						kind === 'filter'
							? (await getFilter(ctx.db, ctx.user.id, id)).text
							: (await getBuild(ctx.db, ctx.user.id, id)).xml
				}
			}),
		reportGame: protectedProcedure.input(gameReport).mutation(async ({ ctx, input }) => {
			const row = { state: JSON.stringify(input), updatedAt: Date.now() }
			await ctx.db
				.insert(gameStates)
				.values({ userId: ctx.user.id, ...row })
				.onConflictDoUpdate({ target: gameStates.userId, set: row })
		}),
		reportQuotes: protectedProcedure.input(quoteReport).mutation(async ({ ctx, input }) => {
			// Only leagues that poe.ninja lists, so reports cannot grow the table without bound.
			if (!(await leagues()).leagues.some(({ id }) => id === input.league))
				throw new TRPCError({ code: 'BAD_REQUEST', message: 'Unknown league.' })
			const observedAt = Date.now()
			await ctx.db
				.insert(tradeQuotes)
				.values(
					input.quotes.map(quote => ({ ...quote, league: input.league, userId: ctx.user.id, observedAt }))
				)
				.onConflictDoUpdate({
					target: [tradeQuotes.league, tradeQuotes.name, tradeQuotes.userId],
					set: { value: sql`excluded.value`, observedAt: sql`excluded.observed_at` }
				})
		}),
		game: protectedProcedure.query(async ({ ctx }) => {
			const [row] = await ctx.db.select().from(gameStates).where(eq(gameStates.userId, ctx.user.id))
			// Parsing again gives rows that older helpers stored the current shape.
			return row ? { ...gameReport.parse(JSON.parse(row.state)), updated_at: row.updatedAt } : null
		}),
		// F7 on a rare item. The helper sends the trade site's cheapest listings that are at least as good, and they
		// price the item. Without them StashSage's models on the player's PC do. Without either, as from an MCP client,
		// the copied text goes to StashSage. The text is never stored, so the Price page keeps only the parse.
		checkItem: protectedProcedure
			.input(
				z.object({
					text: z.string().min(1).max(10_000),
					live: liveReport.optional(),
					model: modelReport.optional()
				})
			)
			.mutation(async ({ ctx, input }) => {
				const item = readItem(input.text)
				if (!item) throw new TRPCError({ code: 'BAD_REQUEST', message: 'Copy a complete rare item.' })
				const { live, model } = input
				// Only leagues that poe.ninja lists open a trade search from the Price page.
				for (const report of [live, model])
					if (report && !(await leagues()).leagues.some(({ id }) => id === report.league))
						throw new TRPCError({ code: 'BAD_REQUEST', message: 'Unknown league.' })
				const checkedAt = Date.now()
				const priced = async (): Promise<Check> => {
					if (model) return { ...model, item, ...(live && { total: 0 }), checkedAt }
					const key = ctx.env.STASHSAGE_API_KEY
					const league = key
						? await resolveLeague(key, (await leagues()).leagues)
						: 'Price checks are not set up on this server.'
					const { mods = [], ...found } =
						typeof league === 'string'
							? { asOf: null, listings: [], error: league }
							: await comparables(ctx.env.DB, key as string, league, input.text)
					// The local parse keeps every displayed roll. StashSage's parse only adds rolls it lacks.
					const own = new Set(item.mods.map(mod => normal(mod.pattern)))
					return {
						...found,
						league: typeof league === 'string' ? (live?.league ?? '') : league.trade,
						item: { ...item, mods: [...item.mods, ...mods.filter(mod => !own.has(normal(mod.pattern)))] },
						// The helper looked and the trade site lists no item that is as good.
						...(live && { total: 0 }),
						checkedAt
					}
				}
				const check: Check = live?.listings.length
					? { ...live, item, asOf: new Date(checkedAt).toISOString(), checkedAt }
					: await priced()
				const row = { check: JSON.stringify(check), updatedAt: checkedAt }
				// A check that started earlier never replaces the answer to a later one.
				await ctx.db
					.insert(itemChecks)
					.values({ userId: ctx.user.id, ...row })
					.onConflictDoUpdate({
						target: itemChecks.userId,
						set: row,
						setWhere: sql`excluded.updated_at >= ${itemChecks.updatedAt}`
					})
				return check
			}),
		itemCheck: protectedProcedure.query(async ({ ctx }) => {
			const [row] = await ctx.db.select().from(itemChecks).where(eq(itemChecks.userId, ctx.user.id))
			return row ? (JSON.parse(row.check) as Check) : null
		}),
		sessions: protectedProcedure.query(({ ctx }) =>
			ctx.db
				.select({ id: session.id, createdAt: session.createdAt, updatedAt: session.updatedAt })
				.from(session)
				.where(helperSessions(ctx.user.id))
				.orderBy(desc(session.createdAt))
		),
		disconnect: protectedProcedure.input(z.object({ id: z.string().min(1) })).mutation(async ({ ctx, input }) => {
			const [deleted] = await ctx.db
				.delete(session)
				.where(and(eq(session.id, input.id), helperSessions(ctx.user.id)))
				.returning({ id: session.id })
			if (!deleted) throw new TRPCError({ code: 'NOT_FOUND' })
			return deleted
		})
	})
})

export type AppRouter = typeof appRouter
