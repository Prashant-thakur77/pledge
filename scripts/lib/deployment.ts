import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { type NetworkName, root } from './net.ts';

export interface Upgrade {
  wasm_hash: string;
  replaces: string;
  proposal: number;
  ready_at: string;
  propose_tx: string;
  execute_tx?: string;
  /** When the ledger closed with the upgrade. */
  executed_at?: string;
}

/** Public facts about a deployment. Safe to commit. */
export interface Deployment {
  network: NetworkName;
  passphrase: string;
  deployed_at: string;
  ledger: number;
  registry: string;
  wasm_hash: string;
  mock_oracle: string;
  reflector_fx: string | null;
  tokens: { USDC: string; EURC: string };
  usdc_issuer: string;
  roles: Record<'deployer' | 'steward' | 'binder' | 'arbiter', string>;
  id_salt: string;
  /** Contracts behind passkey accounts. */
  smart_account: { wasm_hash: string; webauthn_verifier: string };
  /** EXAMPLE lending apps running one code: `alone` keeps only its own list, `shared` also takes each invoice in the register. Written by scripts/lib/lenders.ts. */
  lenders?: { alone: [string, string]; shared: [string, string] };
  /** Contract that issues a note token per financed invoice. Written by scripts/lib/market.ts, like the vault, the passport and the cover pool. */
  notes?: string;
  /** Hash of the note contract that `notes` deploys. */
  note_wasm_hash?: string;
  /** Vault that funds only invoices meeting its policy. */
  vault?: string;
  /** Test USDC the project put into the vault and the cover pool so that visitors' invoices fit their rules. Written by scripts/seed-market.ts. */
  vault_seed?: { usdc: string; txs: string[]; at: string };
  cover_seed?: { usdc: string; txs: string[]; at: string };
  /** Repayment history read from the register. */
  passport?: string;
  /** Trade-credit cover priced from the passport. */
  cover?: string;
  /** Earlier contracts that a corrected version took over from. They cannot be upgraded or removed. Written by scripts/deploy-market.ts and scripts/deploy-lenders.ts. */
  replaced?: {
    at: string;
    notes?: string;
    vault?: string;
    passport?: string;
    cover?: string;
    lenders?: Deployment['lenders'];
  }[];
  /** Median of the EUR feeds of two providers. Written by eval/price_guard_check.ts. */
  price_guard?: string;
  /** The change that makes the register read the guard. Written by scripts/feed.ts. */
  feed_change?: {
    currency: string;
    from: string;
    to: string;
    proposal: number;
    ready_at: string;
    propose_tx: string;
    execute_tx?: string;
    executed_at?: string;
  };
  /** The Soroswap testnet router and factory that eval/soroswap_check.ts trades through. */
  soroswap?: { router: string; factory: string };
  /** Contract that pays an invoice from local-currency tokens through a Soroswap swap. Written by eval/soroswap_check.ts. */
  local_pay?: string;
  /** Entries in the Stellar Registry. */
  stellar_registry?: { code: string; version: string; name: string; publish_tx: string; name_tx: string };
  /** TEST invoices that the site checks live. Written by scripts/seed.ts. */
  showcase?: {
    seller_gstin: string;
    free: { key: string; document: string };
    taken: { key: string; document: string };
    factor_a: string;
    factor_b: string;
  };
  /** Sellers of our own scripts. The lists for visitors leave their invoices out. */
  load_test_sellers?: string[];
  /** Changes of code: the first brought version 2, the next version 3. Written by scripts/upgrade.ts. */
  upgrades?: Upgrade[];
  gov_keys: { kid: string; issuer: string; test: boolean }[];
}

const path = (network: NetworkName) =>
  // PLEDGE_DEPLOYMENT names the file of another register, for runs that must not touch the public one.
  process.env.PLEDGE_DEPLOYMENT ??
  // A local deployment only exists on one machine.
  (network === 'local' ? `${root}.local/deployment.json` : `${root}deployments/${network}.json`);

export function loadDeployment(network: NetworkName): Deployment {
  if (!existsSync(path(network))) throw new Error(`Nothing is deployed on ${network}. Run pnpm deploy:${network}.`);
  return JSON.parse(readFileSync(path(network), 'utf8'));
}

export function saveDeployment(d: Deployment) {
  mkdirSync(`${root}.local`, { recursive: true });
  writeFileSync(path(d.network), JSON.stringify(d, null, 2) + '\n');
}

/** Keeps the invoices of a script's seller off the lists for visitors, who could pay them, once the service is deployed again. */
export function notForVisitors(network: NetworkName, seller: string) {
  const d = loadDeployment(network);
  saveDeployment({ ...d, load_test_sellers: [...(d.load_test_sellers ?? []), seller] });
}
