// The service with an empty database and a ledger that answers as a test says. Shared by the tests of its routes.
import { Keypair, type xdr } from '@stellar/stellar-sdk';
import { generateKeyPairSync } from 'node:crypto';
import { createApp } from '../src/app.ts';
import type { Context } from '../src/context.ts';
import { openSqlite } from '../src/sqlite.ts';

export const REGISTRY = 'CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ';
export const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
export const OTHER = 'CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ';
export const salt = 'aa'.repeat(32);
export const someone = Keypair.random().publicKey();
export const invoiceKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
}).privateKey;

export function setup(change: Partial<Context> = {}) {
  const sent: unknown[] = [];
  const ctx = {
    deployment: { network: 'test', registry: REGISTRY, tokens: { USDC, EURC: OTHER }, id_salt: salt, ledger: 1 },
    db: openSqlite(),
    rpc: {
      health: async () => {
        throw new Error('offline');
      },
    },
    chain: { refusal: async () => 2, signed: async (func: unknown) => ({ func, auth: [] }) },
    relay: async (call: unknown) => {
      sent.push(call);
      return { success: true, hash: 'h', status: 'confirmed' };
    },
    demo: { binder: Keypair.random(), treasury: Keypair.random(), seller: Keypair.random(), invoiceKey },
    allow: async () => true,
    ...change,
  } as unknown as Context;
  const app = createApp(() => ctx);
  const post = async (path: string, body: object) => {
    const r = await app.request(path, { method: 'POST', body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as { [k: string]: unknown } };
  };
  return { app, ctx, post, sent };
}

export const b64 = (func: xdr.HostFunction) => func.toXdr('base64');
