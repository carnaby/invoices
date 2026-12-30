import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb, truncateAll } from '@invoices/db/src/testing';
import { userPasskeys, users, webauthnChallenges, type Db } from '@invoices/db';
import type { PasskeyProof } from '@invoices/shared';
import { createTestContext, resolveUserId } from '../context';
import { createCaller } from '../app-router';
import { createSession, registerUser } from '../../auth/auth.service';
import { loginThrottle, passkeyOptionsThrottle } from '../../auth/login-throttle';
import { webauthnConfig } from '../../auth/passkeys/config';
import { SoftAuthenticator } from '../../auth/passkeys/soft-authenticator';

const REFUSED = { code: 'UNAUTHORIZED', message: 'Passkey sa nepodarilo overiť. Skúste to znova alebo použite heslo.' };
const NOT_CREATED = { code: 'BAD_REQUEST', message: 'Passkey sa nepodarilo vytvoriť. Skúste to znova.' };
const NOT_FOUND = { code: 'NOT_FOUND', message: 'Passkey neexistuje' };
const WRONG_PASSWORD = { code: 'UNAUTHORIZED', message: 'Nesprávne aktuálne heslo' };
const BLOCKED = { code: 'TOO_MANY_REQUESTS' };
const UNKNOWN_ID = '3f0c1d52-8f0e-4b5f-9d55-0f5b0c3c2a11';
const PASSWORD = 'password123';
const withPassword: PasskeyProof = { type: 'password', password: PASSWORD };
const { origin } = webauthnConfig();

let db: Db; let close: () => Promise<void>;
beforeAll(async () => { const t = await createTestDb(); db = t.db; close = t.close; });
afterAll(async () => close());
beforeEach(async () => {
  loginThrottle.reset();
  passkeyOptionsThrottle.reset();
  await truncateAll(db);
});

const createUser = (username = 'owner') => registerUser(db, { username, password: PASSWORD });

/** A browser signed in as the user, in a session of its own. */
async function signedIn(userId: string, clientIp?: string) {
  const ctx = createTestContext(db, userId, clientIp);
  ctx.cookieJar.token = await createSession(db, userId);
  return createCaller(ctx);
}
/** A browser without a session. */
function visitor(clientIp?: string) {
  const ctx = createTestContext(db, null, clientIp);
  return { ctx, api: createCaller(ctx) };
}
type Caller = ReturnType<typeof createCaller>;

async function addPasskey(caller: Caller, name = 'Laptop', proof = withPassword) {
  const device = new SoftAuthenticator(origin);
  const options = await caller.auth.passkeys.addOptions({ proof });
  const passkey = await caller.auth.passkeys.add({ name, response: device.register(options) });
  return { device, passkey };
}
async function passkeyProof(caller: Caller, device: SoftAuthenticator, action: { action: 'add' } | { action: 'delete'; id: string }) {
  return { type: 'passkey' as const, response: device.login(await caller.auth.passkeys.proofOptions(action)) };
}
type LoginOptions = Parameters<SoftAuthenticator['login']>[1];
/** Returns the cookies and not the context: a failed assertion would print the whole database client in it. */
async function login(device: SoftAuthenticator, opts?: LoginOptions, clientIp?: string) {
  const { ctx, api } = visitor(clientIp);
  const user = await api.auth.passkeys.login({ response: device.login(await api.auth.passkeys.loginOptions(), opts) });
  return { cookies: ctx.cookieJar, user };
}

describe('adding a passkey and signing in', () => {
  it('signs in with a passkey that was added after a password proof', async () => {
    const user = await createUser();
    const caller = await signedIn(user.id);
    const { device, passkey } = await addPasskey(caller, '  Laptop ');
    expect(passkey).toEqual({ id: expect.any(String), name: 'Laptop', createdAt: expect.any(Date), lastUsedAt: null });
    expect(await caller.auth.passkeys.list()).toEqual([passkey]);

    const { cookies, user: loggedIn } = await login(device);
    expect(loggedIn).toEqual({ id: user.id, username: 'owner' });
    await expect(resolveUserId(db, cookies.token)).resolves.toBe(user.id);
    expect(cookies.nonce).toBeUndefined();
    expect(await caller.auth.passkeys.list()).toEqual([{ ...passkey, lastUsedAt: expect.any(Date) }]);
  });

  it('options demand user verification and a resident key; login options name no credentials', async () => {
    const user = await createUser();
    const caller = await signedIn(user.id);
    const { device } = await addPasskey(caller);
    const id = device.credentialId.toString('base64url');

    const creation = await caller.auth.passkeys.addOptions({ proof: withPassword });
    expect(creation).toMatchObject({
      rp: { name: 'Faktúry', id: webauthnConfig().rpId },
      user: { id: Buffer.from(user.id.replaceAll('-', ''), 'hex').toString('base64url'), name: 'owner', displayName: 'owner' },
      attestation: 'none',
      timeout: 120_000,
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      excludeCredentials: [{ id, transports: ['internal'] }],
    });
    expect(creation.pubKeyCredParams.map((p) => p.alg)).toEqual([-8, -7, -257]);

    const loginOptions = await visitor().api.auth.passkeys.loginOptions();
    expect(loginOptions).toMatchObject({ rpId: webauthnConfig().rpId, userVerification: 'required', timeout: 120_000 });
    expect(loginOptions.allowCredentials).toBeUndefined();

    const proofOptions = await caller.auth.passkeys.proofOptions({ action: 'add' });
    expect(proofOptions).toMatchObject({ userVerification: 'required', allowCredentials: [{ id }] });
  });

  it('keeps several passkeys, oldest first; the second is added with a proof from the first', async () => {
    const caller = await signedIn((await createUser()).id);
    const first = await addPasskey(caller, 'Laptop');
    const second = await addPasskey(caller, 'Phone', await passkeyProof(caller, first.device, { action: 'add' }));
    expect((await caller.auth.passkeys.list()).map((p) => p.name)).toEqual(['Laptop', 'Phone']);
    await expect(login(first.device)).resolves.toMatchObject({ user: { username: 'owner' } });
    await expect(login(second.device)).resolves.toMatchObject({ user: { username: 'owner' } });
  });

  it('refuses a credential that is stored already, also for another user', async () => {
    const caller = await signedIn((await createUser()).id);
    const { device } = await addPasskey(caller);
    const other = await signedIn((await createUser('other')).id);
    for (const c of [caller, other]) {
      const response = device.register(await c.auth.passkeys.addOptions({ proof: withPassword }));
      await expect(c.auth.passkeys.add({ name: 'Again', response })).rejects.toMatchObject({
        code: 'CONFLICT', message: 'Tento passkey už je pridaný.',
      });
    }
    expect(await db.select().from(userPasskeys)).toHaveLength(1);
  });

  it('stores only the transports it knows, whatever the browser sends', async () => {
    const caller = await signedIn((await createUser()).id);
    const response = new SoftAuthenticator(origin).register(await caller.auth.passkeys.addOptions({ proof: withPassword }));
    response.response.transports = ['usb', 5, 'made-up'];
    await caller.auth.passkeys.add({ name: 'Key', response });
    expect((await db.select().from(userPasskeys))[0].transports).toEqual(['usb']);
  });
});

describe('challenges', () => {
  it('add is refused without addOptions and with a login or proof challenge', async () => {
    const user = await createUser();
    const caller = await signedIn(user.id);
    const { api } = visitor();
    const device = new SoftAuthenticator(origin);
    const creation = await caller.auth.passkeys.addOptions({ proof: withPassword });
    const challenges = [
      Buffer.alloc(32, 1).toString('base64url'), // never issued
      (await api.auth.passkeys.loginOptions()).challenge,
      (await caller.auth.passkeys.proofOptions({ action: 'add' })).challenge,
    ];
    for (const challenge of challenges) {
      const response = device.register({ ...creation, challenge });
      await expect(caller.auth.passkeys.add({ name: 'Laptop', response })).rejects.toMatchObject(NOT_CREATED);
    }
    expect(await caller.auth.passkeys.list()).toEqual([]);
  });

  it('creation options are bound to the session and work once', async () => {
    const user = await createUser();
    const [a, b] = [await signedIn(user.id), await signedIn(user.id)];
    const response = new SoftAuthenticator(origin).register(await a.auth.passkeys.addOptions({ proof: withPassword }));
    await expect(b.auth.passkeys.add({ name: 'Laptop', response })).rejects.toMatchObject(NOT_CREATED);
    await expect(a.auth.passkeys.add({ name: 'Laptop', response })).resolves.toMatchObject({ name: 'Laptop' });
    await expect(a.auth.passkeys.add({ name: 'Laptop', response })).rejects.toMatchObject(NOT_CREATED);
  });

  it('a proof is bound to the session', async () => {
    const user = await createUser();
    const [a, b] = [await signedIn(user.id), await signedIn(user.id)];
    const { device } = await addPasskey(a);
    const proof = await passkeyProof(a, device, { action: 'add' });
    await expect(b.auth.passkeys.addOptions({ proof })).rejects.toMatchObject(REFUSED);
    await expect(a.auth.passkeys.addOptions({ proof })).resolves.toHaveProperty('challenge');
    await expect(a.auth.passkeys.addOptions({ proof })).rejects.toMatchObject(REFUSED);
  });

  it('a login is bound to the browser that asked for the options', async () => {
    const { device } = await addPasskey(await signedIn((await createUser()).id));
    const [a, b, noNonce] = [visitor(), visitor(), visitor()];
    const response = device.login(await a.api.auth.passkeys.loginOptions());
    await b.api.auth.passkeys.loginOptions();
    expect(b.ctx.cookieJar.nonce).not.toBe(a.ctx.cookieJar.nonce);
    await expect(b.api.auth.passkeys.login({ response })).rejects.toMatchObject(REFUSED);
    await expect(noNonce.api.auth.passkeys.login({ response })).rejects.toMatchObject(REFUSED);
    expect(b.ctx.cookieJar.token).toBeUndefined();
    await expect(a.api.auth.passkeys.login({ response })).resolves.toMatchObject({ username: 'owner' });
  });

  it('a login response cannot be replayed, not even with its nonce', async () => {
    const { device } = await addPasskey(await signedIn((await createUser()).id));
    const { ctx, api } = visitor();
    // Counter 0 stays valid, so only the challenge can refuse the replay.
    const response = device.login(await api.auth.passkeys.loginOptions(), { counter: 0 });
    const { nonce } = ctx.cookieJar;
    await api.auth.passkeys.login({ response });
    ctx.cookieJar.nonce = nonce;
    await expect(api.auth.passkeys.login({ response })).rejects.toMatchObject(REFUSED);
  });

  it('refuses an expired challenge and clears it with the next one', async () => {
    const { device } = await addPasskey(await signedIn((await createUser()).id));
    const { api } = visitor();
    const response = device.login(await api.auth.passkeys.loginOptions());
    const [row] = await db.select().from(webauthnChallenges);
    expect(row.expiresAt.getTime() - Date.now()).toBeGreaterThan(4 * 60_000);
    expect(row.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(5 * 60_000);
    await db.update(webauthnChallenges).set({ expiresAt: new Date(Date.now() - 1000) });
    await expect(api.auth.passkeys.login({ response })).rejects.toMatchObject(REFUSED);
    await api.auth.passkeys.loginOptions();
    expect(await db.select().from(webauthnChallenges)).toHaveLength(1);
  });

  it('of two parallel logins with one response exactly one succeeds', async () => {
    const { device } = await addPasskey(await signedIn((await createUser()).id));
    const { api } = visitor();
    const response = device.login(await api.auth.passkeys.loginOptions(), { counter: 0 });
    const results = await Promise.allSettled([api.auth.passkeys.login({ response }), api.auth.passkeys.login({ response })]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  it('stores only hashes', async () => {
    const { ctx, api } = visitor();
    const { challenge } = await api.auth.passkeys.loginOptions();
    const stored = JSON.stringify(await db.select().from(webauthnChallenges));
    expect(stored).not.toContain(challenge);
    expect(stored).not.toContain(ctx.cookieJar.nonce);
  });
});

describe('verification', () => {
  it('login refuses a wrong origin, a wrong RP ID and a user who was not verified', async () => {
    const { device } = await addPasskey(await signedIn((await createUser()).id));
    await expect(login(device, { origin: 'https://evil.example.com' })).rejects.toMatchObject(REFUSED);
    await expect(login(device, { rpId: 'evil.example.com' })).rejects.toMatchObject(REFUSED);
    await expect(login(device, { uv: false })).rejects.toMatchObject(REFUSED);
    await expect(login(device)).resolves.toMatchObject({ user: { username: 'owner' } });
  });

  it('login refuses a challenge that was issued for a proof or for a new passkey', async () => {
    const caller = await signedIn((await createUser()).id);
    const { device } = await addPasskey(caller);
    const others = [
      (await caller.auth.passkeys.proofOptions({ action: 'add' })).challenge,
      (await caller.auth.passkeys.addOptions({ proof: withPassword })).challenge,
    ];
    for (const challenge of others) {
      const { api } = visitor();
      const options = await api.auth.passkeys.loginOptions();
      await expect(api.auth.passkeys.login({ response: device.login({ ...options, challenge }) })).rejects.toMatchObject(REFUSED);
    }
  });

  it('add refuses a wrong origin, a wrong RP ID and a user who was not verified', async () => {
    const caller = await signedIn((await createUser()).id);
    const device = new SoftAuthenticator(origin);
    for (const opts of [{ origin: 'https://evil.example.com' }, { rpId: 'evil.example.com' }, { uv: false }]) {
      const response = device.register(await caller.auth.passkeys.addOptions({ proof: withPassword }), opts);
      await expect(caller.auth.passkeys.add({ name: 'Laptop', response })).rejects.toMatchObject(NOT_CREATED);
    }
    expect(await caller.auth.passkeys.list()).toEqual([]);
  });

  it('refuses a counter that does not move forward', async () => {
    const { device } = await addPasskey(await signedIn((await createUser()).id));
    await login(device, { counter: 5 });
    await expect(login(device, { counter: 5 })).rejects.toMatchObject(REFUSED);
    await expect(login(device, { counter: 4 })).rejects.toMatchObject(REFUSED);
    await expect(login(device, { counter: 0 })).rejects.toMatchObject(REFUSED);
    await expect(login(device, { counter: 6 })).resolves.toBeTruthy();
  });

  it('of two parallel logins with the same counter exactly one succeeds', async () => {
    const { device } = await addPasskey(await signedIn((await createUser()).id));
    const results = await Promise.allSettled([login(device, { counter: 7 }), login(device, { counter: 7 })]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  });

  it('accepts an authenticator without a counter (always 0) repeatedly', async () => {
    const { device } = await addPasskey(await signedIn((await createUser()).id));
    await login(device, { counter: 0 });
    await expect(login(device, { counter: 0 })).resolves.toBeTruthy();
  });

  it('an unknown credential and a bad signature get the same answer', async () => {
    const caller = await signedIn((await createUser()).id);
    const { device } = await addPasskey(caller);
    await expect(login(new SoftAuthenticator(origin))).rejects.toMatchObject(REFUSED);

    // The right credential id, signed by another key.
    const forged = visitor();
    const response = new SoftAuthenticator(origin).login(await forged.api.auth.passkeys.loginOptions());
    const id = device.credentialId.toString('base64url');
    await expect(forged.api.auth.passkeys.login({ response: { ...response, id, rawId: id } })).rejects.toMatchObject(REFUSED);
  });

  it('refuses a user handle of another user', async () => {
    const { device } = await addPasskey(await signedIn((await createUser()).id));
    const other = await createUser('other');
    const { api } = visitor();
    const response = device.login(await api.auth.passkeys.loginOptions());
    response.response.userHandle = Buffer.from(other.id.replaceAll('-', ''), 'hex').toString('base64url');
    await expect(api.auth.passkeys.login({ response })).rejects.toMatchObject(REFUSED);
  });

  it('accepts a missing or empty user handle', async () => {
    const { device } = await addPasskey(await signedIn((await createUser()).id));
    for (const userHandle of [undefined, null, '']) {
      const { api } = visitor();
      const response = device.login(await api.auth.passkeys.loginOptions());
      response.response.userHandle = userHandle;
      await expect(api.auth.passkeys.login({ response })).resolves.toMatchObject({ username: 'owner' });
    }
  });

  it('a refused answer uses up its challenge, also with an unknown passkey', async () => {
    const { device } = await addPasskey(await signedIn((await createUser()).id));
    const { api } = visitor();
    const options = await api.auth.passkeys.loginOptions();
    await expect(api.auth.passkeys.login({ response: new SoftAuthenticator(origin).login(options) })).rejects.toMatchObject(REFUSED);
    await expect(api.auth.passkeys.login({ response: device.login(options) })).rejects.toMatchObject(REFUSED);
  });

  it('a response without a usable challenge is refused, not a server error', async () => {
    const { device } = await addPasskey(await signedIn((await createUser()).id));
    const { api } = visitor();
    const options = await api.auth.passkeys.loginOptions();
    const response = device.login({ ...options, challenge: 5 as never });
    await expect(api.auth.passkeys.login({ response })).rejects.toMatchObject(REFUSED);
    response.response.clientDataJSON = 'bm90IGpzb24';
    await expect(api.auth.passkeys.login({ response })).rejects.toMatchObject(REFUSED);
  });

  it('a failing database is a server error, not a refused passkey', async () => {
    const caller = await signedIn((await createUser()).id);
    const { device } = await addPasskey(caller);
    const { ctx, api } = visitor();
    const response = device.login(await api.auth.passkeys.loginOptions());
    const broken = Object.assign(Object.create(db) as Db, {
      delete: () => { throw new Error('database down'); },
    });
    await expect(createCaller({ ...ctx, db: broken }).auth.passkeys.login({ response })).rejects.toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
    });
  });
});

describe('proofs and ownership', () => {
  it("another user's passkey is no proof", async () => {
    const owner = await signedIn((await createUser()).id);
    const { device, passkey } = await addPasskey(owner);
    const other = await signedIn((await createUser('other')).id);
    const others = await addPasskey(other);

    await expect(owner.auth.passkeys.addOptions({ proof: await passkeyProof(owner, others.device, { action: 'add' }) }))
      .rejects.toMatchObject(REFUSED);
    const proof = await passkeyProof(owner, others.device, { action: 'delete', id: passkey.id });
    await expect(owner.auth.passkeys.delete({ id: passkey.id, proof })).rejects.toMatchObject(REFUSED);
    expect(await owner.auth.passkeys.list()).toHaveLength(1);
    await expect(login(device)).resolves.toBeTruthy();
  });

  it('a proof is valid only for its action', async () => {
    const caller = await signedIn((await createUser()).id);
    const a = await addPasskey(caller, 'A');
    const b = await addPasskey(caller, 'B');
    const { id } = b.passkey;

    const forAdd = await passkeyProof(caller, a.device, { action: 'add' });
    await expect(caller.auth.passkeys.delete({ id, proof: forAdd })).rejects.toMatchObject(REFUSED);
    const forA = await passkeyProof(caller, a.device, { action: 'delete', id: a.passkey.id });
    await expect(caller.auth.passkeys.delete({ id, proof: forA })).rejects.toMatchObject(REFUSED);
    await expect(caller.auth.passkeys.addOptions({ proof: forA })).rejects.toMatchObject(REFUSED);
    const { ctx, api } = visitor();
    ctx.userId = (await db.select().from(users))[0].id;
    ctx.cookieJar.token = await createSession(db, ctx.userId);
    const signIn = { type: 'passkey' as const, response: a.device.login(await api.auth.passkeys.loginOptions()) };
    await expect(api.auth.passkeys.addOptions({ proof: signIn })).rejects.toMatchObject(REFUSED);
    expect(await caller.auth.passkeys.list()).toHaveLength(2);

    const forB = await passkeyProof(caller, a.device, { action: 'delete', id });
    await expect(caller.auth.passkeys.delete({ id, proof: forB })).resolves.toEqual({ ok: true });
    expect((await caller.auth.passkeys.list()).map((p) => p.name)).toEqual(['A']);
    await expect(login(b.device)).rejects.toMatchObject(REFUSED);
  });

  it("another user's passkey can be neither renamed, deleted nor seen", async () => {
    const { passkey } = await addPasskey(await signedIn((await createUser()).id));
    const other = await signedIn((await createUser('other')).id);
    for (const id of [passkey.id, UNKNOWN_ID]) {
      await expect(other.auth.passkeys.rename({ id, name: 'Mine' })).rejects.toMatchObject(NOT_FOUND);
      await expect(other.auth.passkeys.proofOptions({ action: 'delete', id })).rejects.toMatchObject(NOT_FOUND);
      await expect(other.auth.passkeys.delete({ id, proof: withPassword })).rejects.toMatchObject(NOT_FOUND);
    }
    expect(await other.auth.passkeys.list()).toEqual([]);
    expect(await db.select().from(userPasskeys)).toMatchObject([{ id: passkey.id, name: 'Laptop' }]);
  });

  it('renames a passkey', async () => {
    const caller = await signedIn((await createUser()).id);
    const { passkey } = await addPasskey(caller);
    await expect(caller.auth.passkeys.rename({ id: passkey.id, name: ' Phone ' })).resolves.toEqual({ ...passkey, name: 'Phone' });
    expect(await caller.auth.passkeys.list()).toEqual([{ ...passkey, name: 'Phone' }]);
  });

  it('a wrong password changes nothing', async () => {
    const caller = await signedIn((await createUser()).id);
    const { passkey } = await addPasskey(caller);
    const proof: PasskeyProof = { type: 'password', password: 'wrongwrong' };
    await expect(caller.auth.passkeys.addOptions({ proof })).rejects.toMatchObject(WRONG_PASSWORD);
    await expect(caller.auth.passkeys.delete({ id: passkey.id, proof })).rejects.toMatchObject(WRONG_PASSWORD);
    expect(await caller.auth.passkeys.list()).toEqual([passkey]);
    expect(await db.select().from(webauthnChallenges)).toEqual([]);
  });
});

describe('limits', () => {
  it('failed password proofs, passkey logins and password logins share one limit per IP', async () => {
    const user = await createUser();
    const { device } = await addPasskey(await signedIn(user.id));
    const ip = '203.0.113.7';
    const caller = await signedIn(user.id, ip);
    const { api } = visitor(ip);
    const wrong: PasskeyProof = { type: 'password', password: 'wrongwrong' };
    for (let i = 0; i < 3; i++) await expect(caller.auth.passkeys.addOptions({ proof: wrong })).rejects.toMatchObject(WRONG_PASSWORD);
    await expect(login(device, { uv: false }, ip)).rejects.toMatchObject(REFUSED);
    const badProof = { type: 'passkey' as const, response: device.login(await caller.auth.passkeys.proofOptions({ action: 'add' }), { uv: false }) };
    await expect(caller.auth.passkeys.addOptions({ proof: badProof })).rejects.toMatchObject(REFUSED);

    await expect(caller.auth.passkeys.addOptions({ proof: withPassword })).rejects.toMatchObject(BLOCKED);
    await expect(login(device, {}, ip)).rejects.toMatchObject(BLOCKED);
    await expect(api.auth.login({ username: 'owner', password: PASSWORD })).rejects.toMatchObject(BLOCKED);
    await expect(login(device, {}, '198.51.100.1')).resolves.toBeTruthy();
  });

  it('guessing the password of an account does not block its passkeys', async () => {
    const { device } = await addPasskey(await signedIn((await createUser()).id));
    for (let i = 0; i < 30; i++) loginThrottle.begin(`203.0.113.${i}`, 'owner');
    await expect(visitor('198.51.100.1').api.auth.login({ username: 'owner', password: PASSWORD })).rejects.toMatchObject(BLOCKED);
    await expect(login(device, {}, '198.51.100.1')).resolves.toBeTruthy();
  });

  it('one IP gets 30 login or proof options, also when they succeed', async () => {
    const ip = '203.0.113.7';
    const caller = await signedIn((await createUser()).id, ip);
    const { device } = await addPasskey(caller);
    await login(device, {}, ip);
    await caller.auth.passkeys.proofOptions({ action: 'add' });
    const { api } = visitor(ip);
    for (let i = 0; i < 28; i++) await api.auth.passkeys.loginOptions();
    await expect(api.auth.passkeys.loginOptions()).rejects.toMatchObject(BLOCKED);
    await expect(caller.auth.passkeys.proofOptions({ action: 'add' })).rejects.toMatchObject(BLOCKED);
    await expect(visitor('198.51.100.1').api.auth.passkeys.loginOptions()).resolves.toHaveProperty('challenge');
  });
});

describe('password and sessions', () => {
  it('after the last passkey is deleted the password still works', async () => {
    const caller = await signedIn((await createUser()).id);
    const { device, passkey } = await addPasskey(caller);
    await expect(caller.auth.passkeys.delete({ id: passkey.id, proof: withPassword })).resolves.toEqual({ ok: true });
    expect(await caller.auth.passkeys.list()).toEqual([]);
    await expect(login(device)).rejects.toMatchObject(REFUSED);
    await expect(visitor().api.auth.login({ username: 'owner', password: PASSWORD })).resolves.toMatchObject({ username: 'owner' });
  });

  it('a password change keeps passkeys working', async () => {
    const caller = await signedIn((await createUser()).id);
    const { device } = await addPasskey(caller);
    await caller.auth.changePassword({ currentPassword: PASSWORD, newPassword: 'newpassword456' });
    await expect(login(device)).resolves.toMatchObject({ user: { username: 'owner' } });
  });

  it('everything but the login needs a session', async () => {
    const { passkeys } = visitor().api.auth;
    const id = UNKNOWN_ID;
    const response = new SoftAuthenticator(origin).login({ challenge: 'abc' });
    const NO_SESSION = { code: 'UNAUTHORIZED', message: 'Musíte byť prihlásený' };
    await expect(passkeys.list()).rejects.toMatchObject(NO_SESSION);
    await expect(passkeys.proofOptions({ action: 'add' })).rejects.toMatchObject(NO_SESSION);
    await expect(passkeys.addOptions({ proof: withPassword })).rejects.toMatchObject(NO_SESSION);
    await expect(passkeys.add({ name: 'Laptop', response })).rejects.toMatchObject(NO_SESSION);
    await expect(passkeys.rename({ id, name: 'Laptop' })).rejects.toMatchObject(NO_SESSION);
    await expect(passkeys.delete({ id, proof: withPassword })).rejects.toMatchObject(NO_SESSION);
  });
});
