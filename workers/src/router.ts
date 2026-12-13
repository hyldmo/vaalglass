import { TRPCError } from '@trpc/server'
import { and, desc, eq } from '@vaalglass/db'
import { savedBuildParts, savedBuilds, savedFilters } from '@vaalglass/db/schema'
import { z } from 'zod'
import * as build from './build'
import { decodeContent, encodeCode } from './build/codec'
import { load } from './build/model'
import * as catalog from './catalog'
import * as combat from './combat'
import * as companion from './companion'
import { validateFilter } from './filter'
import * as rules from './rules'
import * as status from './status'
import { applyTheme, themeArguments } from './themes'
import { protectedProcedure, publicProcedure, t } from './trpc'

const savedId = z.object({ id: z.uuid() })
// D1 rejects values over 2,000,000 bytes, so large share codes are stored in parts.
const PART_CHARS = 1_500_000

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
				.select({ id: savedFilters.id, name: savedFilters.name })
				.from(savedFilters)
				.where(eq(savedFilters.userId, ctx.user.id))
				.orderBy(desc(savedFilters.createdAt))
		),
		create: protectedProcedure
			.input(z.object({ name: z.string().trim().min(1), text: z.string().min(1) }))
			.mutation(async ({ ctx, input }) => {
				const id = crypto.randomUUID()
				await ctx.db.insert(savedFilters).values({
					...input,
					id,
					userId: ctx.user.id,
					createdAt: Date.now()
				})
				return { id }
			}),
		get: protectedProcedure.input(savedId).query(async ({ ctx, input }) => {
			const [saved] = await ctx.db
				.select({ name: savedFilters.name, text: savedFilters.text })
				.from(savedFilters)
				.where(and(eq(savedFilters.id, input.id), eq(savedFilters.userId, ctx.user.id)))
			if (!saved) throw new TRPCError({ code: 'NOT_FOUND' })
			return saved
		}),
		remove: protectedProcedure.input(savedId).mutation(async ({ ctx, input }) => {
			const [deleted] = await ctx.db
				.delete(savedFilters)
				.where(and(eq(savedFilters.id, input.id), eq(savedFilters.userId, ctx.user.id)))
				.returning({ id: savedFilters.id })
			if (!deleted) throw new TRPCError({ code: 'NOT_FOUND' })
			return deleted
		})
	}),
	savedBuilds: t.router({
		list: protectedProcedure.query(({ ctx }) =>
			ctx.db
				.select({ id: savedBuilds.id, name: savedBuilds.name })
				.from(savedBuilds)
				.where(eq(savedBuilds.userId, ctx.user.id))
				.orderBy(desc(savedBuilds.updatedAt))
		),
		get: protectedProcedure.input(savedId).query(async ({ ctx, input }) => {
			const parts = await ctx.db
				.select({ name: savedBuilds.name, code: savedBuildParts.code })
				.from(savedBuilds)
				.innerJoin(savedBuildParts, eq(savedBuildParts.buildId, savedBuilds.id))
				.where(and(eq(savedBuilds.id, input.id), eq(savedBuilds.userId, ctx.user.id)))
				.orderBy(savedBuildParts.part)
			if (!parts.length) throw new TRPCError({ code: 'NOT_FOUND' })
			const code = parts.map(({ code }) => code).join('')
			return { name: parts[0].name, xml: await decodeContent(code, { preserveBOM: true }) }
		}),
		save: protectedProcedure
			.input(z.object({ id: z.uuid().optional(), name: z.string().trim().min(1), xml: z.string() }))
			.mutation(async ({ ctx, input }) => {
				try {
					load(input.xml)
				} catch (cause) {
					if (!(cause instanceof build.BuildError)) throw cause
					// biome-ignore lint/style/useErrorCause: TRPCError accepts its cause in the first argument.
					throw new TRPCError({ code: 'BAD_REQUEST', message: cause.message, cause })
				}
				const id = input.id ?? crypto.randomUUID()
				if (input.id) {
					const [owned] = await ctx.db
						.select({ id: savedBuilds.id })
						.from(savedBuilds)
						.where(and(eq(savedBuilds.id, id), eq(savedBuilds.userId, ctx.user.id)))
					if (!owned) throw new TRPCError({ code: 'NOT_FOUND' })
				}
				const code = await encodeCode(input.xml)
				const meta = { name: input.name, updatedAt: Date.now() }
				// One batch runs as one transaction, so a failed update keeps the previous build.
				await ctx.db.batch([
					input.id
						? ctx.db
								.update(savedBuilds)
								.set(meta)
								.where(and(eq(savedBuilds.id, id), eq(savedBuilds.userId, ctx.user.id)))
						: ctx.db.insert(savedBuilds).values({ ...meta, id, userId: ctx.user.id }),
					ctx.db.delete(savedBuildParts).where(eq(savedBuildParts.buildId, id)),
					...Array.from({ length: Math.ceil(code.length / PART_CHARS) }, (_, part) =>
						ctx.db
							.insert(savedBuildParts)
							.values({ buildId: id, part, code: code.slice(part * PART_CHARS, (part + 1) * PART_CHARS) })
					)
				])
				return { id }
			}),
		remove: protectedProcedure.input(savedId).mutation(async ({ ctx, input }) => {
			const [deleted] = await ctx.db
				.delete(savedBuilds)
				.where(and(eq(savedBuilds.id, input.id), eq(savedBuilds.userId, ctx.user.id)))
				.returning({ id: savedBuilds.id })
			if (!deleted) throw new TRPCError({ code: 'NOT_FOUND' })
			return deleted
		})
	})
})

export type AppRouter = typeof appRouter
