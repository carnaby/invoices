import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { and, eq, gt } from 'drizzle-orm';
import { sessions, type Db } from '@invoices/db';
import { CHALLENGE_TTL_MS } from '../auth/passkeys/config';

export interface TrpcContext {
  db: Db;
  userId: string | null;
  /** Visitor IP (from X-Forwarded-For via Express `trust proxy`, see main.ts). */
  clientIp: string;
  getSessionToken(): string | undefined;
  setSessionCookie(token: string | null): void;
  /** Ties a passkey sign-in to the browser that asked for its options. */
  getPasskeyNonce(): string | undefined;
  setPasskeyNonceCookie(nonce: string | null): void;
}

export const SESSION_COOKIE = 'sid';
export const PASSKEY_NONCE_COOKIE = 'pk_nonce';
export const SESSION_TTL_DAYS = 30;

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function resolveUserId(db: Db, token: string | undefined): Promise<string | null> {
  if (!token) return null;
  const [row] = await db
    .select({ userId: sessions.userId })
    .from(sessions)
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, new Date())));
  return row?.userId ?? null;
}

/** `Secure` in production: the cookie never goes over plain http (e.g. the first request before Caddy's redirect). */
function cookieOptions() {
  return { httpOnly: true, sameSite: 'lax' as const, path: '/', secure: process.env.NODE_ENV === 'production' };
}

function nonceCookieOptions() {
  return { ...cookieOptions(), sameSite: 'strict' as const, path: '/trpc' };
}

export function createContextFactory(db: Db) {
  return async ({ req, res }: { req: Request; res: Response }): Promise<TrpcContext> => {
    const token = (req.cookies?.[SESSION_COOKIE] as string | undefined) ?? undefined;
    const userId = await resolveUserId(db, token);
    return {
      db,
      userId,
      clientIp: req.ip ?? req.socket?.remoteAddress ?? 'unknown',
      getSessionToken: () => token,
      setSessionCookie: (newToken) => {
        if (newToken === null) {
          res.clearCookie(SESSION_COOKIE, cookieOptions());
        } else {
          res.cookie(SESSION_COOKIE, newToken, {
            ...cookieOptions(),
            maxAge: SESSION_TTL_DAYS * 24 * 60 * 60 * 1000,
          });
        }
      },
      getPasskeyNonce: () => req.cookies?.[PASSKEY_NONCE_COOKIE] as string | undefined,
      setPasskeyNonceCookie: (nonce) => {
        if (nonce === null) res.clearCookie(PASSKEY_NONCE_COOKIE, nonceCookieOptions());
        else res.cookie(PASSKEY_NONCE_COOKIE, nonce, { ...nonceCookieOptions(), maxAge: CHALLENGE_TTL_MS });
      },
    };
  };
}

/** In-memory context for integration tests — captures the cookies instead of HTTP. */
export function createTestContext(db: Db, userId: string | null = null, clientIp = '127.0.0.1') {
  const ctx = {
    db,
    userId,
    clientIp,
    cookieJar: {} as { token?: string; nonce?: string },
    getSessionToken: (): string | undefined => ctx.cookieJar.token,
    setSessionCookie: (t: string | null) => {
      if (t === null) delete ctx.cookieJar.token;
      else ctx.cookieJar.token = t;
    },
    getPasskeyNonce: (): string | undefined => ctx.cookieJar.nonce,
    setPasskeyNonceCookie: (nonce: string | null) => {
      if (nonce === null) delete ctx.cookieJar.nonce;
      else ctx.cookieJar.nonce = nonce;
    },
  };
  return ctx;
}
