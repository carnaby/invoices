import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/browser';
import { TRPCClientError } from '@trpc/client';
import { useSyncExternalStore } from 'react';
import type { PasskeyProof } from '@invoices/shared';

type PasskeyResponse = Extract<PasskeyProof, { type: 'passkey' }>['response'];

/** The library's response types have no index signature, which the type of the API input asks for. */
const toApiInput = (response: AuthenticationResponseJSON | RegistrationResponseJSON) =>
  response as unknown as PasskeyResponse;

/** Shows the system prompt to confirm with an existing passkey. */
export async function signWithPasskey(optionsJSON: PublicKeyCredentialRequestOptionsJSON) {
  return toApiInput(await startAuthentication({ optionsJSON }));
}

/** Shows the system prompt to create a passkey. Safari allows it only straight after a tap. */
export async function createPasskey(optionsJSON: PublicKeyCredentialCreationOptionsJSON) {
  return toApiInput(await startRegistration({ optionsJSON }));
}

const neverChanges = () => () => {};

/** False on the server and until the page is mounted; also false on plain http, where browsers have no WebAuthn. */
export function usePasskeySupport(): boolean {
  return useSyncExternalStore(neverChanges, browserSupportsWebAuthn, () => false);
}

/** The library keeps the browser's error name also on its own errors. */
const errorName = (e: unknown) => (e instanceof Error ? e.name : '');

/** The user closed the system prompt or let it time out; browsers do not tell which. */
export function isPromptCancelled(e: unknown): boolean {
  return ['NotAllowedError', 'AbortError'].includes(errorName(e));
}

/**
 * The server accepts a new passkey for 5 minutes after the verification and a prompt may stay open for 2. Later the
 * device would create a passkey that the server refuses, so the prompt is not opened at all.
 */
export const VERIFICATION_VALID_MS = 2.5 * 60_000;
export class VerificationExpiredError extends Error {}

export function passkeyErrorMessage(e: unknown): string {
  if (e instanceof VerificationExpiredError) return 'Overenie medzitým vypršalo. Potvrďte ešte raz, že ste to vy.';
  if (isPromptCancelled(e)) return 'Overenie sa zrušilo alebo vypršal čas. Skúste to znova.';
  if (errorName(e) === 'InvalidStateError') return 'Toto zariadenie už passkey pre tento účet má.';
  if (errorName(e) === 'SecurityError') return 'Passkey na tejto adrese nefunguje.';
  // Without `data` the answer did not come from the API (e.g. no connection) and the message is not in Slovak.
  if (e instanceof TRPCClientError && e.data) return e.message;
  return 'Passkey sa nepodarilo použiť. Skúste to znova.';
}

/** A first name for a new passkey. The order matters: iPhones also say "Mac" and Android also says "Linux". */
export function defaultPasskeyName(userAgent: string): string {
  return ['iPhone', 'iPad', 'Android', 'Mac', 'Windows', 'Linux'].find((name) => userAgent.includes(name)) ?? 'Passkey';
}
