import { and, asc, eq, gt, lt, lte } from 'drizzle-orm';
import { userPasskeys, webauthnChallenges, type Db } from '@invoices/db';
import { hashToken } from '../../trpc/context';
import { CHALLENGE_TTL_MS } from './config';

export type Passkey = typeof userPasskeys.$inferSelect;
export type ChallengePurpose = (typeof webauthnChallenges.$inferSelect)['purpose'];

export function listPasskeys(db: Db, userId: string): Promise<Passkey[]> {
  return db.select().from(userPasskeys).where(eq(userPasskeys.userId, userId)).orderBy(asc(userPasskeys.createdAt));
}

export async function findPasskeyByCredential(db: Db, credentialId: string): Promise<Passkey | undefined> {
  const [row] = await db.select().from(userPasskeys).where(eq(userPasskeys.credentialId, credentialId));
  return row;
}

const owned = (userId: string, id: string) => and(eq(userPasskeys.id, id), eq(userPasskeys.userId, userId));

export async function findUserPasskey(db: Db, userId: string, id: string): Promise<Passkey | undefined> {
  const [row] = await db.select().from(userPasskeys).where(owned(userId, id));
  return row;
}

/** Undefined when the credential is stored already. */
export async function insertPasskey(
  db: Db,
  values: Pick<Passkey, 'userId' | 'credentialId' | 'publicKey' | 'counter' | 'transports' | 'name'>,
): Promise<Passkey | undefined> {
  const [row] = await db
    .insert(userPasskeys)
    .values(values)
    .onConflictDoNothing({ target: userPasskeys.credentialId })
    .returning();
  return row;
}

export async function renamePasskey(db: Db, userId: string, id: string, name: string): Promise<Passkey | undefined> {
  const [row] = await db.update(userPasskeys).set({ name }).where(owned(userId, id)).returning();
  return row;
}

export async function deletePasskey(db: Db, userId: string, id: string): Promise<boolean> {
  const rows = await db.delete(userPasskeys).where(owned(userId, id)).returning({ id: userPasskeys.id });
  return rows.length > 0;
}

/**
 * Records a use only if the signature counter moved forward, in one statement: of two uses with one counter value only
 * the first counts, so a cloned authenticator cannot sign in alongside the real one. An authenticator without a counter
 * always reports 0 and always counts.
 */
export async function recordPasskeyUse(db: Db, id: string, counter: number): Promise<boolean> {
  const rows = await db
    .update(userPasskeys)
    .set({ counter, lastUsedAt: new Date() })
    .where(and(eq(userPasskeys.id, id), counter === 0 ? eq(userPasskeys.counter, 0) : lt(userPasskeys.counter, counter)))
    .returning({ id: userPasskeys.id });
  return rows.length > 0;
}

/** Who may use a challenge and for what: a browser nonce or a session token, and the action. */
export const bindingHash = (parts: string[]): string => hashToken(JSON.stringify(parts));

export async function saveChallenge(db: Db, challenge: string, purpose: ChallengePurpose, binding: string): Promise<void> {
  const now = Date.now();
  await db.delete(webauthnChallenges).where(lte(webauthnChallenges.expiresAt, new Date(now)));
  await db.insert(webauthnChallenges).values({
    challengeHash: hashToken(challenge),
    purpose,
    bindingHash: binding,
    expiresAt: new Date(now + CHALLENGE_TTL_MS),
  });
}

/** Single use: deleted in the statement that checks it, so a replayed or parallel response finds nothing. */
export async function consumeChallenge(db: Db, challenge: string, purpose: ChallengePurpose, binding: string): Promise<boolean> {
  const rows = await db
    .delete(webauthnChallenges)
    .where(
      and(
        eq(webauthnChallenges.challengeHash, hashToken(challenge)),
        eq(webauthnChallenges.purpose, purpose),
        eq(webauthnChallenges.bindingHash, binding),
        gt(webauthnChallenges.expiresAt, new Date()),
      ),
    )
    .returning({ challengeHash: webauthnChallenges.challengeHash });
  return rows.length > 0;
}
