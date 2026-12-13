import { initTRPC, TRPCError } from "@trpc/server";
import { and, type createDb, desc, eq } from "@vaalglass/db";
import { savedFilters } from "@vaalglass/db/schema";
import { z } from "zod";
import { validateFilter } from "./filter";
import type { neverSink } from "./neversink";
import { applyTheme, themeArguments } from "./themes";

interface Context {
  upstream: ReturnType<typeof neverSink>;
  db: ReturnType<typeof createDb>;
  getUser: () => Promise<{ id: string; name: string } | null>;
  passwordSignInAvailable: boolean;
  steamSignInAvailable: boolean;
}

const t = initTRPC.context<Context>().create();
const publicProcedure = t.procedure;
const protectedProcedure = t.procedure.use(async ({ ctx, next }) => {
  const user = await ctx.getUser();
  if (!user) throw new TRPCError({ code: "UNAUTHORIZED" });
  return next({ ctx: { user } });
});

const filterId = z.object({ id: z.uuid() });

export const appRouter = t.router({
  account: t.router({
    session: publicProcedure.query(async ({ ctx }) => ({
      user: await ctx.getUser(),
      passwordSignInAvailable: ctx.passwordSignInAvailable,
      steamSignInAvailable: ctx.steamSignInAvailable,
    })),
  }),
  filter: t.router({
    preview: publicProcedure
      .input(themeArguments)
      .mutation(async ({ ctx, input }) => {
        try {
          const text = await ctx.upstream.resolve(input.filter_source);
          const result = await applyTheme(text, input);
          return {
            ...result,
            validation: validateFilter(result.patched_text, input.console_safe),
          };
        } catch (cause) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              cause instanceof Error
                ? cause.message
                : "Could not build the filter.",
            cause,
          });
        }
      }),
  }),
  saved: t.router({
    list: protectedProcedure.query(({ ctx }) =>
      ctx.db
        .select({ id: savedFilters.id, name: savedFilters.name })
        .from(savedFilters)
        .where(eq(savedFilters.userId, ctx.user.id))
        .orderBy(desc(savedFilters.createdAt)),
    ),
    create: protectedProcedure
      .input(
        z.object({ name: z.string().trim().min(1), text: z.string().min(1) }),
      )
      .mutation(async ({ ctx, input }) => {
        const id = crypto.randomUUID();
        await ctx.db.insert(savedFilters).values({
          ...input,
          id,
          userId: ctx.user.id,
          createdAt: Date.now(),
        });
        return { id };
      }),
    get: protectedProcedure.input(filterId).query(async ({ ctx, input }) => {
      const [saved] = await ctx.db
        .select({ name: savedFilters.name, text: savedFilters.text })
        .from(savedFilters)
        .where(
          and(
            eq(savedFilters.id, input.id),
            eq(savedFilters.userId, ctx.user.id),
          ),
        );
      if (!saved) throw new TRPCError({ code: "NOT_FOUND" });
      return saved;
    }),
    remove: protectedProcedure
      .input(filterId)
      .mutation(async ({ ctx, input }) => {
        const [deleted] = await ctx.db
          .delete(savedFilters)
          .where(
            and(
              eq(savedFilters.id, input.id),
              eq(savedFilters.userId, ctx.user.id),
            ),
          )
          .returning({ id: savedFilters.id });
        if (!deleted) throw new TRPCError({ code: "NOT_FOUND" });
        return deleted;
      }),
  }),
});

export type AppRouter = typeof appRouter;
