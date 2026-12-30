import { env } from '../../env';

/** How long a challenge, and the browser nonce it is bound to, can be used. */
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;

/**
 * The relying party, only from the server configuration and never from a request header. Read inside each ceremony,
 * so a malformed WEB_ORIGIN breaks passkeys but does not stop the API from starting.
 */
export function webauthnConfig(webOrigin: string = env.webOrigin): { rpId: string; origin: string } {
  const url = new URL(webOrigin);
  return { rpId: url.hostname, origin: url.origin };
}
