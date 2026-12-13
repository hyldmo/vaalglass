import { initTRPC, TRPCError } from '@trpc/server'
import type { createDb } from '@vaalglass/db'
import type { Bindings } from './auth'
import type { neverSink } from './neversink'

interface Context {
	env: Bindings
	upstream: ReturnType<typeof neverSink>
	db: ReturnType<typeof createDb>
	getUser: () => Promise<{ id: string; name: string } | null>
	passwordSignInAvailable: boolean
	steamSignInAvailable: boolean
}

export const t = initTRPC.context<Context>().create()
export const publicProcedure = t.procedure
export const protectedProcedure = t.procedure.use(async ({ ctx, next }) => {
	const user = await ctx.getUser()
	if (!user) throw new TRPCError({ code: 'UNAUTHORIZED' })
	return next({ ctx: { user } })
})
