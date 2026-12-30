import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { users } from '@invoices/db';
import { changePasswordSchema, loginSchema, registerSchema } from '@invoices/shared';
import { authedProcedure, publicProcedure, router } from '../trpc';
import { isRegistrationEnabled } from '../../env';
import { loginThrottle } from '../../auth/login-throttle';
import { passkeysRouter } from './passkeys';
import { changeUserPassword, createSession, destroySession, registerUser, verifyCredentials } from '../../auth/auth.service';

export const authRouter = router({
  registrationEnabled: publicProcedure.query(() => isRegistrationEnabled()),
  register: publicProcedure.input(registerSchema).mutation(async ({ ctx, input }) => {
    if (!isRegistrationEnabled()) {
      throw new TRPCError({ code: 'FORBIDDEN', message: 'Registrácia nových účtov je vypnutá.' });
    }
    const user = await registerUser(ctx.db, input);
    ctx.setSessionCookie(await createSession(ctx.db, user.id));
    return user;
  }),
  login: publicProcedure.input(loginSchema).mutation(async ({ ctx, input }) => {
    const attempt = loginThrottle.begin(ctx.clientIp, input.username);
    const user = await verifyCredentials(ctx.db, input);
    attempt.succeeded();
    ctx.setSessionCookie(await createSession(ctx.db, user.id));
    return user;
  }),
  logout: publicProcedure.mutation(async ({ ctx }) => {
    const token = ctx.getSessionToken();
    if (token) await destroySession(ctx.db, token);
    ctx.setSessionCookie(null);
    return { ok: true };
  }),
  me: publicProcedure.query(async ({ ctx }) => {
    if (!ctx.userId) return null;
    const [u] = await ctx.db
      .select({ id: users.id, username: users.username })
      .from(users)
      .where(eq(users.id, ctx.userId));
    return u ?? null;
  }),
  changePassword: authedProcedure.input(changePasswordSchema).mutation(async ({ ctx, input }) => {
    return changeUserPassword(ctx.db, ctx.userId, ctx.getSessionToken(), input);
  }),
  passkeys: passkeysRouter,
});
