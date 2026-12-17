// ML-DSA-44 keys and signatures for the post-quantum account (contracts/pq-account).
//
//   node scripts/pq-sign.ts keygen [seed-hex]
//     Prints {"seed", "public_key"}. The 32-byte seed is the secret key: keep it safe.
//   PQ_SEED=<seed-hex> node scripts/pq-sign.ts sign <payload-hex>
//     Signs a 32-byte payload, such as the hash of a Soroban authorisation entry.
//     Prints {"public_key", "payload", "signature"}.
//
// The account checks the signature with an empty context string, which is what this
// script uses. Signing is hedged: two signatures of the same payload differ, and both verify.
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const SEED_LEN = 32;
export const PAYLOAD_LEN = 32;
export const PUBLIC_KEY_LEN = 1312;
export const SIGNATURE_LEN = 2420;

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

export function fromHex(s: string, length: number, what: string): Uint8Array {
  if (!new RegExp(`^[0-9a-fA-F]{${2 * length}}$`).test(s)) throw new Error(`${what} must be ${length} bytes of hex`);
  return Uint8Array.from(Buffer.from(s, 'hex'));
}

export function keygen(seed: Uint8Array = randomBytes(SEED_LEN)): { seed: Uint8Array; publicKey: Uint8Array } {
  if (seed.length !== SEED_LEN) throw new Error(`the seed must be ${SEED_LEN} bytes`);
  return { seed, publicKey: ml_dsa44.keygen(seed).publicKey };
}

export function sign(seed: Uint8Array, payload: Uint8Array): Uint8Array {
  if (payload.length !== PAYLOAD_LEN) throw new Error(`the payload must be ${PAYLOAD_LEN} bytes`);
  return ml_dsa44.sign(payload, ml_dsa44.keygen(seed).secretKey);
}

export function verify(publicKey: Uint8Array, payload: Uint8Array, signature: Uint8Array): boolean {
  return ml_dsa44.verify(signature, payload, publicKey);
}

function main([command, arg]: string[]): object {
  if (command === 'keygen') {
    const { seed, publicKey } = keygen(arg === undefined ? undefined : fromHex(arg, SEED_LEN, 'the seed'));
    return { seed: hex(seed), public_key: hex(publicKey) };
  }
  if (command === 'sign' && arg !== undefined) {
    const secret = process.env.PQ_SEED;
    if (!secret) throw new Error('set PQ_SEED to the hex seed from keygen');
    const seed = fromHex(secret, SEED_LEN, 'PQ_SEED');
    const payload = fromHex(arg, PAYLOAD_LEN, 'the payload');
    return { public_key: hex(keygen(seed).publicKey), payload: hex(payload), signature: hex(sign(seed, payload)) };
  }
  throw new Error('usage: pq-sign.ts keygen [seed-hex] | PQ_SEED=<hex> pq-sign.ts sign <payload-hex>');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(main(process.argv.slice(2)), null, 2));
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
