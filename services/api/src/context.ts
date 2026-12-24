import type { Keypair } from '@stellar/stellar-sdk';
import type { Chain } from './chain.ts';
import type { Db } from './db.ts';
import type { PaidCheck } from './paid.ts';
import type { Relay } from './relay.ts';
import type { Rpc } from './rpc.ts';

/** Public facts about the deployment that the site needs. */
export interface Deployment {
  network: string;
  passphrase: string;
  ledger: number;
  registry: string;
  tokens: { USDC: string; EURC: string };
  usdc_issuer: string;
  id_salt: string;
  showcase?: { seller_gstin: string };
  load_test_sellers?: string[];
  smart_account?: { wasm_hash: string; webauthn_verifier: string };
  /** Contracts built on the registry: the notes factory, the code of each note, and the vault. */
  notes?: string;
  note_wasm_hash?: string;
  vault?: string;
  /** The EXAMPLE lending apps. */
  lenders?: Record<'alone' | 'shared', string[]>;
  [other: string]: unknown;
}

export interface Context {
  deployment: Deployment;
  rpcUrl: string;
  friendbot: string;
  db: Db;
  rpc: Rpc;
  chain: Chain;
  relay: Relay;
  /** Keys of the MOCK demo helpers. Without them the helpers are off. */
  demo?: {
    binder: Keypair;
    treasury: Keypair;
    /** Plays the seller for visitors who want to try the financier's side. */
    seller: Keypair;
    /** PEM of the RSA key that signs TEST invoices. */
    invoiceKey: string;
  };
  /** Left out where payments do not work, such as a local network. */
  paid?: PaidCheck;
  /** Answers kept at the edge, served when the database fails. */
  kept?: { get(key: string): Promise<unknown>; put(key: string, body: unknown): Promise<void> };
  /** Whether a visitor may make one more request of this kind. */
  allow: (kind: 'relay' | 'demo' | 'read', visitor: string) => Promise<boolean>;
}
