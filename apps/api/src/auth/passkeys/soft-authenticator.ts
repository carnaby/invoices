import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/server';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import type { PasskeyResponse } from './ceremony';

type Cbor = Parameters<typeof isoCBOR.encode>[0];
const b64u = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest();

/**
 * A WebAuthn authenticator in software, only for tests: one P-256 (ES256) credential, attestation "none".
 * Both methods return the JSON a browser would send.
 */
export class SoftAuthenticator {
  readonly credentialId = randomBytes(16);
  private readonly keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  private counter = 0;
  private userHandle: string | undefined;

  constructor(private readonly origin: string) {}

  register(
    options: PublicKeyCredentialCreationOptionsJSON,
    opts: { origin?: string; uv?: boolean; rpId?: string } = {},
  ): PasskeyResponse {
    this.userHandle = options.user.id;
    const idLength = Buffer.alloc(2);
    idLength.writeUInt16BE(this.credentialId.length);
    const attested = Buffer.concat([Buffer.alloc(16), idLength, this.credentialId, this.coseKey()]);
    // Flags: user present (0x01), user verified (0x04), attested credential data (0x40).
    const authData = this.authData(opts.rpId ?? options.rp.id ?? this.rpId, opts.uv === false ? 0x41 : 0x45, attested);
    const attestation = new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]);
    return this.response({
      clientDataJSON: b64u(this.clientData('webauthn.create', options.challenge, opts.origin)),
      attestationObject: b64u(isoCBOR.encode(attestation as unknown as Cbor)),
      transports: ['internal'],
    });
  }

  login(
    options: PublicKeyCredentialRequestOptionsJSON,
    opts: { origin?: string; counter?: number; uv?: boolean; rpId?: string } = {},
  ): PasskeyResponse {
    this.counter = opts.counter ?? this.counter + 1;
    const authData = this.authData(opts.rpId ?? options.rpId ?? this.rpId, opts.uv === false ? 0x01 : 0x05);
    const clientData = this.clientData('webauthn.get', options.challenge, opts.origin);
    return this.response({
      clientDataJSON: b64u(clientData),
      authenticatorData: b64u(authData),
      signature: b64u(sign('sha256', Buffer.concat([authData, sha256(clientData)]), this.keys.privateKey)),
      userHandle: this.userHandle,
    });
  }

  private get rpId(): string {
    return new URL(this.origin).hostname;
  }

  private response(response: Record<string, unknown>): PasskeyResponse {
    const id = b64u(this.credentialId);
    return { id, rawId: id, type: 'public-key', clientExtensionResults: {}, response };
  }

  private clientData(type: 'webauthn.create' | 'webauthn.get', challenge: string, origin = this.origin): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  private authData(rpId: string, flags: number, attested = Buffer.alloc(0)): Buffer {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.counter);
    return Buffer.concat([sha256(rpId), Buffer.from([flags]), count, attested]);
  }

  private coseKey(): Buffer {
    const jwk = this.keys.publicKey.export({ format: 'jwk' });
    const key = new Map<number, number | Uint8Array>([
      [1, 2], // kty: EC2
      [3, -7], // alg: ES256
      [-1, 1], // crv: P-256
      [-2, Buffer.from(jwk.x!, 'base64url')],
      [-3, Buffer.from(jwk.y!, 'base64url')],
    ]);
    return Buffer.from(isoCBOR.encode(key as unknown as Cbor));
  }
}
