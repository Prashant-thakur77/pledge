// A passkey device in software, for tests that run without a person. It signs
// with P-256 the way a phone does, but its key is in memory and unprotected.
import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from 'node:crypto';
import type { PasskeyOptions } from '@pledge/wallet';

const b64 = (b: Uint8Array | string) => Buffer.from(b).toString('base64url');

export function softwareAuthenticator(
  rpId = 'localhost',
  origin = `http://${rpId}:3000`,
): NonNullable<PasskeyOptions['webAuthn']> {
  const keys = new Map<string, KeyObject>();
  const rpIdHash = createHash('sha256').update(rpId).digest();
  // User present and user verified.
  const data = (flags: number, rest: Uint8Array = new Uint8Array()) =>
    Buffer.concat([rpIdHash, Buffer.from([flags, 0, 0, 0, 0]), rest]);
  const client = (type: string, challenge: string) =>
    b64(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

  return {
    startRegistration: async ({ optionsJSON }) => {
      const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
      const id = randomBytes(20);
      keys.set(b64(id), privateKey);
      const { x, y } = publicKey.export({ format: 'jwk' });
      // A COSE key: kty EC2, alg ES256, curve P-256, then both coordinates.
      const cose = Buffer.concat([
        Buffer.from('a5010203262001215820', 'hex'),
        Buffer.from(x!, 'base64url'),
        Buffer.from('225820', 'hex'),
        Buffer.from(y!, 'base64url'),
      ]);
      const authData = data(0x45, Buffer.concat([Buffer.alloc(16), Buffer.from([0, id.length]), id, cose]));
      return {
        id: b64(id),
        rawId: b64(id),
        type: 'public-key',
        clientExtensionResults: {},
        authenticatorAttachment: 'platform',
        response: {
          clientDataJSON: client('webauthn.create', optionsJSON.challenge),
          authenticatorData: b64(authData),
          attestationObject: b64(
            Buffer.concat([
              Buffer.from('a363666d74646e6f6e656761747453746d74a068617574684461746158', 'hex'),
              Buffer.from([authData.length]),
              authData,
            ]),
          ),
          publicKey: b64(publicKey.export({ type: 'spki', format: 'der' })),
          publicKeyAlgorithm: -7,
          transports: ['internal'],
        },
      };
    },
    startAuthentication: async ({ optionsJSON }) => {
      const id = optionsJSON.allowCredentials?.[0]?.id ?? [...keys.keys()].at(-1)!;
      const key = keys.get(id);
      if (!key) throw new Error('This authenticator has no such passkey.');
      const clientDataJSON = client('webauthn.get', optionsJSON.challenge);
      const authenticatorData = data(0x05);
      const hash = createHash('sha256').update(Buffer.from(clientDataJSON, 'base64url')).digest();
      return {
        id,
        rawId: id,
        type: 'public-key',
        clientExtensionResults: {},
        authenticatorAttachment: 'platform',
        response: {
          clientDataJSON,
          authenticatorData: b64(authenticatorData),
          signature: b64(sign('sha256', Buffer.concat([authenticatorData, hash]), key)),
        },
      };
    },
  };
}
