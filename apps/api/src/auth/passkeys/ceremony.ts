import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import type { Db } from '@invoices/db';
import type { PasskeyProof } from '@invoices/shared';
import { webauthnConfig } from './config';
import {
  bindingHash, consumeChallenge, findPasskeyByCredential, listPasskeys, recordPasskeyUse, saveChallenge,
  type ChallengePurpose, type Passkey,
} from './store';

/** A browser response as it passed the input schema; the library checks the inside. */
export type PasskeyResponse = Extract<PasskeyProof, { type: 'passkey' }>['response'];
/** What a proof confirms. A proof for one action, passkey or session is worth nothing for another. */
export type ProofAction = { action: 'add' } | { action: 'delete'; id: string };
export type NewCredential = Pick<Passkey, 'credentialId' | 'publicKey' | 'counter' | 'transports'>;

const TIMEOUT_MS = 120_000;
/** EdDSA, ES256, RS256: what authenticators offer. The library default may add algorithms that are experimental in Node. */
const ALGORITHMS = [-8, -7, -257];
/** The browser reports these, so only known values are stored. */
const TRANSPORTS = ['ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb'];

const loginBinding = (nonce: string) => bindingHash(['login', nonce]);
const createBinding = (sessionToken: string) => bindingHash(['create', sessionToken]);
const proofBinding = (sessionToken: string, use: ProofAction) =>
  bindingHash(use.action === 'add' ? ['add', sessionToken] : ['delete', sessionToken, use.id]);

/** The WebAuthn user handle: the bytes of the user's random UUID, which hold no personal data. */
const userHandle = (userId: string) => new Uint8Array(Buffer.from(userId.replaceAll('-', ''), 'hex'));

/**
 * The challenge check for the library. The library turns every error into a refused response, so a database error is
 * kept here and thrown again after it: a failing database is a server error, never a refused passkey.
 */
function challengeCheck(db: Db, purpose: ChallengePurpose, binding: string) {
  let failure: { error: unknown } | undefined;
  return {
    consume: async (challenge: unknown): Promise<boolean> => {
      if (typeof challenge !== 'string') return false;
      try {
        return await consumeChallenge(db, challenge, purpose, binding);
      } catch (error) {
        failure = { error };
        return false;
      }
    },
    rethrow: () => {
      if (failure) throw failure.error;
    },
  };
}

/** The passkey that signed this challenge, or null for any reason to refuse it. Records the use of the passkey. */
async function verifyAssertion(
  db: Db,
  response: PasskeyResponse,
  use: { purpose: 'login' | 'proof'; binding: string; userId?: string },
): Promise<Passkey | null> {
  const { rpId, origin } = webauthnConfig();
  const passkey = await findPasskeyByCredential(db, response.id);
  if (!passkey || (use.userId !== undefined && passkey.userId !== use.userId)) return null;
  const handle = response.response.userHandle;
  if (handle != null && handle !== Buffer.from(userHandle(passkey.userId)).toString('base64url')) return null;

  const challenge = challengeCheck(db, use.purpose, use.binding);
  let newCounter: number;
  try {
    const result = await verifyAuthenticationResponse({
      response: response as unknown as AuthenticationResponseJSON,
      expectedChallenge: challenge.consume,
      expectedOrigin: origin,
      expectedRPID: rpId,
      requireUserVerification: true,
      credential: {
        id: passkey.credentialId,
        publicKey: new Uint8Array(Buffer.from(passkey.publicKey, 'base64url')),
        counter: passkey.counter,
        transports: passkey.transports,
      },
    });
    if (!result.verified) return null;
    newCounter = result.authenticationInfo.newCounter;
  } catch {
    challenge.rethrow();
    return null;
  }
  return (await recordPasskeyUse(db, passkey.id, newCounter)) ? passkey : null;
}

/** Names no credentials: the browser offers any passkey it has for this site. */
export async function loginOptions(db: Db, nonce: string): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const options = await generateAuthenticationOptions({
    rpID: webauthnConfig().rpId, userVerification: 'required', timeout: TIMEOUT_MS,
  });
  await saveChallenge(db, options.challenge, 'login', loginBinding(nonce));
  return options;
}

export function verifyLogin(db: Db, nonce: string, response: PasskeyResponse): Promise<Passkey | null> {
  return verifyAssertion(db, response, { purpose: 'login', binding: loginBinding(nonce) });
}

export async function proofOptions(
  db: Db, userId: string, sessionToken: string, use: ProofAction,
): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const passkeys = await listPasskeys(db, userId);
  const options = await generateAuthenticationOptions({
    rpID: webauthnConfig().rpId,
    userVerification: 'required',
    timeout: TIMEOUT_MS,
    allowCredentials: passkeys.map((p) => ({ id: p.credentialId, transports: p.transports })),
  });
  await saveChallenge(db, options.challenge, 'proof', proofBinding(sessionToken, use));
  return options;
}

/** Whether a passkey of this user confirmed exactly this action in this session. */
export async function verifyProof(
  db: Db, userId: string, sessionToken: string, use: ProofAction, response: PasskeyResponse,
): Promise<boolean> {
  const passkey = await verifyAssertion(db, response, { purpose: 'proof', binding: proofBinding(sessionToken, use), userId });
  return passkey !== null;
}

export async function creationOptions(
  db: Db, user: { id: string; username: string }, sessionToken: string,
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const passkeys = await listPasskeys(db, user.id);
  const options = await generateRegistrationOptions({
    rpName: 'Faktúry',
    rpID: webauthnConfig().rpId,
    userName: user.username,
    userDisplayName: user.username,
    userID: userHandle(user.id),
    attestationType: 'none',
    supportedAlgorithmIDs: ALGORITHMS,
    timeout: TIMEOUT_MS,
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    excludeCredentials: passkeys.map((p) => ({ id: p.credentialId, transports: p.transports })),
  });
  await saveChallenge(db, options.challenge, 'create', createBinding(sessionToken));
  return options;
}

/** The credential the browser created for this session, or null for any reason to refuse it. */
export async function verifyCreation(db: Db, sessionToken: string, response: PasskeyResponse): Promise<NewCredential | null> {
  const { rpId, origin } = webauthnConfig();
  const challenge = challengeCheck(db, 'create', createBinding(sessionToken));
  try {
    const result = await verifyRegistrationResponse({
      response: response as unknown as RegistrationResponseJSON,
      expectedChallenge: challenge.consume,
      expectedOrigin: origin,
      expectedRPID: rpId,
      requireUserVerification: true,
      supportedAlgorithmIDs: ALGORITHMS,
    });
    if (!result.verified) return null;
    const { credential } = result.registrationInfo;
    const reported: unknown = credential.transports;
    return {
      credentialId: credential.id,
      publicKey: Buffer.from(credential.publicKey).toString('base64url'),
      counter: credential.counter,
      transports: Array.isArray(reported) ? TRANSPORTS.filter((t) => reported.includes(t)) : [],
    };
  } catch {
    challenge.rethrow();
    return null;
  }
}
