import { randomBytes } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { users, type Db } from '@invoices/db';
import {
  addPasskeySchema, deletePasskeySchema, passkeyProofOptionsSchema, passkeyProofSchema, passkeyResponseSchema,
  renamePasskeySchema, type PasskeyProof,
} from '@invoices/shared';
import { authedProcedure, publicProcedure, router } from '../trpc';
import type { TrpcContext } from '../context';
import { createSession, verifyUserPassword } from '../../auth/auth.service';
import { loginThrottle, passkeyOptionsThrottle } from '../../auth/login-throttle';
import {
  creationOptions, loginOptions, proofOptions, verifyCreation, verifyLogin, verifyProof, type ProofAction,
} from '../../auth/passkeys/ceremony';
import { deletePasskey, findUserPasskey, insertPasskey, listPasskeys, renamePasskey, type Passkey } from '../../auth/passkeys/store';

/** One message for every reason, so the answer does not tell which passkeys exist. */
const refused = () =>
  new TRPCError({ code: 'UNAUTHORIZED', message: 'Passkey sa nepodarilo overiť. Skúste to znova alebo použite heslo.' });
const notFound = () => new TRPCError({ code: 'NOT_FOUND', message: 'Passkey neexistuje' });
const noSession = () => new TRPCError({ code: 'UNAUTHORIZED', message: 'Musíte byť prihlásený' });

const toListItem = ({ id, name, createdAt, lastUsedAt }: Passkey) => ({ id, name, createdAt, lastUsedAt });

async function findUser(db: Db, userId: string): Promise<{ id: string; username: string }> {
  const [user] = await db.select({ id: users.id, username: users.username }).from(users).where(eq(users.id, userId));
  if (!user) throw noSession();
  return user;
}

function sessionToken(ctx: TrpcContext): string {
  const token = ctx.getSessionToken();
  if (!token) throw noSession();
  return token;
}

/** Fresh verification: a session alone, however new, may neither add nor delete a passkey. */
async function requireProof(ctx: TrpcContext & { userId: string }, use: ProofAction, proof: PasskeyProof): Promise<void> {
  if (proof.type === 'password') {
    const { username } = await findUser(ctx.db, ctx.userId);
    const attempt = loginThrottle.begin(ctx.clientIp, username);
    if (!(await verifyUserPassword(ctx.db, ctx.userId, proof.password))) {
      throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Nesprávne aktuálne heslo' });
    }
    attempt.succeeded();
    return;
  }
  const attempt = loginThrottle.begin(ctx.clientIp, null);
  if (!(await verifyProof(ctx.db, ctx.userId, sessionToken(ctx), use, proof.response))) throw refused();
  attempt.succeeded();
}

export const passkeysRouter = router({
  loginOptions: publicProcedure.mutation(async ({ ctx }) => {
    passkeyOptionsThrottle.begin(ctx.clientIp, null);
    const nonce = randomBytes(32).toString('hex');
    const options = await loginOptions(ctx.db, nonce);
    ctx.setPasskeyNonceCookie(nonce);
    return options;
  }),
  login: publicProcedure.input(z.object({ response: passkeyResponseSchema })).mutation(async ({ ctx, input }) => {
    const attempt = loginThrottle.begin(ctx.clientIp, null);
    const nonce = ctx.getPasskeyNonce();
    const passkey = nonce ? await verifyLogin(ctx.db, nonce, input.response) : null;
    if (!passkey) throw refused();
    attempt.succeeded();
    const user = await findUser(ctx.db, passkey.userId);
    ctx.setSessionCookie(await createSession(ctx.db, user.id));
    ctx.setPasskeyNonceCookie(null);
    return user;
  }),
  list: authedProcedure.query(async ({ ctx }) => (await listPasskeys(ctx.db, ctx.userId)).map(toListItem)),
  proofOptions: authedProcedure.input(passkeyProofOptionsSchema).mutation(async ({ ctx, input }) => {
    passkeyOptionsThrottle.begin(ctx.clientIp, null);
    if (input.action === 'delete' && !(await findUserPasskey(ctx.db, ctx.userId, input.id))) throw notFound();
    return proofOptions(ctx.db, ctx.userId, sessionToken(ctx), input);
  }),
  addOptions: authedProcedure.input(z.object({ proof: passkeyProofSchema })).mutation(async ({ ctx, input }) => {
    await requireProof(ctx, { action: 'add' }, input.proof);
    return creationOptions(ctx.db, await findUser(ctx.db, ctx.userId), sessionToken(ctx));
  }),
  add: authedProcedure.input(addPasskeySchema).mutation(async ({ ctx, input }) => {
    const credential = await verifyCreation(ctx.db, sessionToken(ctx), input.response);
    if (!credential) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'Passkey sa nepodarilo vytvoriť. Skúste to znova.' });
    }
    const passkey = await insertPasskey(ctx.db, { ...credential, userId: ctx.userId, name: input.name });
    if (!passkey) throw new TRPCError({ code: 'CONFLICT', message: 'Tento passkey už je pridaný.' });
    return toListItem(passkey);
  }),
  rename: authedProcedure.input(renamePasskeySchema).mutation(async ({ ctx, input }) => {
    const passkey = await renamePasskey(ctx.db, ctx.userId, input.id, input.name);
    if (!passkey) throw notFound();
    return toListItem(passkey);
  }),
  delete: authedProcedure.input(deletePasskeySchema).mutation(async ({ ctx, input }) => {
    if (!(await findUserPasskey(ctx.db, ctx.userId, input.id))) throw notFound();
    await requireProof(ctx, { action: 'delete', id: input.id }, input.proof);
    if (!(await deletePasskey(ctx.db, ctx.userId, input.id))) throw notFound();
    return { ok: true };
  }),
});
