import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { type NetworkName, root } from './net.ts';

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
  /** EXAMPLE financing contract that uses the register. Written by eval/pool_check.ts. */
  example_pool?: string;
  /** Contract that issues a note token per financed invoice. Written by eval/notes_vault_check.ts. */
  notes?: string;
  /** Hash of the note contract that `notes` deploys. */
  note_wasm_hash?: string;
  /** Vault that funds only invoices meeting its policy. Written by eval/notes_vault_check.ts. */
  vault?: string;
  /** Test USDC the project put into the vault so that visitors' invoices fit its rules. Written by scripts/seed-vault.ts. */
  vault_seed?: { depositor: string; usdc: string; tx: string; at: string };
  cover_seed?: { depositor: string; usdc: string; tx: string; at: string };
  /** Repayment history read from the register. Written by eval/cover_check.ts. */
  passport?: string;
  /** Trade-credit cover priced from the passport. Written by eval/cover_check.ts. */
  cover?: string;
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
  /** Sellers of eval/soak.ts and eval/testnet_sample.ts, so that readers can tell them from visitors. */
  load_test_sellers?: string[];
  /** The last change of code. Written by scripts/upgrade.ts. */
  upgrade?: {
    wasm_hash: string;
    replaces: string;
    proposal: number;
    ready_at: string;
    propose_tx: string;
    execute_tx?: string;
    /** When the ledger closed with the upgrade. */
    executed_at?: string;
  };
  gov_keys: { kid: string; issuer: string; test: boolean }[];
}

const path = (network: NetworkName) =>
  // A local deployment only exists on one machine.
  network === 'local' ? `${root}.local/deployment.json` : `${root}deployments/${network}.json`;

export function loadDeployment(network: NetworkName): Deployment {
  if (!existsSync(path(network))) throw new Error(`Nothing is deployed on ${network}. Run pnpm deploy:${network}.`);
  return JSON.parse(readFileSync(path(network), 'utf8'));
}

export function saveDeployment(d: Deployment) {
  mkdirSync(`${root}.local`, { recursive: true });
  writeFileSync(path(d.network), JSON.stringify(d, null, 2) + '\n');
}
