import { initTRPC, TRPCError } from '@trpc/server';
import { DrizzleQueryError } from 'drizzle-orm';
import superjson from 'superjson';
import type { TrpcContext } from './context';

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  // The message of a failed query holds the SQL with its parameters, and some procedures are public; the reason goes
  // to the server log (main.ts). Other messages stay: the user needs e.g. what the SMTP server answered.
  errorFormatter: ({ shape, error }) =>
    error.cause instanceof DrizzleQueryError
      ? { ...shape, message: 'Na serveri nastala chyba. Skúste to znova neskôr.' }
      : shape,
});

export const router = t.router;
export const publicProcedure = t.procedure;
export const authedProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.userId) {
    throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Musíte byť prihlásený' });
  }
  return next({ ctx: { ...ctx, userId: ctx.userId } });
});
