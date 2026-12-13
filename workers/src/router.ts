import { TRPCError } from '@trpc/server'
import { and, desc, eq } from '@vaalglass/db'
import { savedFilters } from '@vaalglass/db/schema'
import { z } from 'zod'
import * as build from './build'
import * as catalog from './catalog'
import * as combat from './combat'
import * as companion from './companion'
import { validateFilter } from './filter'
import * as rules from './rules'
import * as status from './status'
import { applyTheme, themeArguments } from './themes'
import { protectedProcedure, publicProcedure, t } from './trpc'

const filterId = z.object({ id: z.uuid() })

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
		get: protectedProcedure.input(filterId).query(async ({ ctx, input }) => {
			const [saved] = await ctx.db
				.select({ name: savedFilters.name, text: savedFilters.text })
				.from(savedFilters)
				.where(and(eq(savedFilters.id, input.id), eq(savedFilters.userId, ctx.user.id)))
			if (!saved) throw new TRPCError({ code: 'NOT_FOUND' })
			return saved
		}),
		remove: protectedProcedure.input(filterId).mutation(async ({ ctx, input }) => {
			const [deleted] = await ctx.db
				.delete(savedFilters)
				.where(and(eq(savedFilters.id, input.id), eq(savedFilters.userId, ctx.user.id)))
				.returning({ id: savedFilters.id })
			if (!deleted) throw new TRPCError({ code: 'NOT_FOUND' })
			return deleted
		})
	})
})

export type AppRouter = typeof appRouter
