import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { Keypair, StrKey } from '@stellar/stellar-sdk';

/** What comes before the 32 secret bytes when an Ed25519 key is written as PKCS #8. */
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');

/** A key pair that signs with the platform's own Ed25519. The library's is written in JavaScript, and its first use in
 * every new copy of the Worker takes longer than a request is allowed. */
export function keyOf(secret: string): Keypair {
  const key = createPrivateKey({
    key: Buffer.concat([PKCS8, StrKey.decodeEd25519SecretSeed(secret)]),
    format: 'der',
    type: 'pkcs8',
  });
  const { x } = createPublicKey(key).export({ format: 'jwk' });
  const pair = new Keypair({ type: 'ed25519', publicKey: Uint8Array.from(Buffer.from(x!, 'base64url')) });
  pair.sign = (data) => Uint8Array.from(sign(null, data, key));
  return pair;
}
