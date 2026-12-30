import { env } from '../../env';

/**
 * The relying party, only from the server configuration and never from a request header. Read inside each ceremony,
 * so a malformed WEB_ORIGIN breaks passkeys but does not stop the API from starting.
 */
export function webauthnConfig(webOrigin: string = env.webOrigin): { rpId: string; origin: string } {
  const url = new URL(webOrigin);
  return { rpId: url.hostname, origin: url.origin };
}
