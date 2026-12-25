// Signing keys of a deployment. They stay in .local/, which git ignores.
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';
import { type NetworkName, root } from './net.ts';

export const ROLES = [
  'deployer',
  'issuer',
  'binder',
  'arbiter',
  'steward',
  'steward2',
  'steward3',
  'seller',
  'buyer',
  'factorA',
  'factorB',
  'agent',
  'payee',
  'treasury',
] as const;
export type Role = (typeof ROLES)[number];

export interface Keys {
  account: (role: Role) => Keypair;
  /** PEM of the RSA key that signs TEST invoices. Not a government key. */
  testInvoiceKey: string;
}

/** Loads the keys of a network and creates the ones that do not exist yet. */
export function loadKeys(network: NetworkName): Keys {
  const path = `${root}.local/${network}.json`;
  const stored: Record<string, string> = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  const before = Object.keys(stored).length;
  for (const role of ROLES) stored[role] ??= Keypair.random().secret();
  stored.testInvoiceKey ??= generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  }).privateKey;
  if (Object.keys(stored).length !== before) {
    mkdirSync(`${root}.local`, { recursive: true });
    writeFileSync(path, JSON.stringify(stored, null, 2), { mode: 0o600 });
    chmodSync(path, 0o600);
  }
  return {
    account: (role) => Keypair.fromSecret(stored[role]!),
    testInvoiceKey: stored.testInvoiceKey,
  };
}
