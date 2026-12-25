// The contracts built on the register: notes, vault, passport and cover pool.
// Their rules are fixed when they are made, so they are written down once, here.
import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { type Deployment, loadDeployment, saveDeployment } from './deployment.ts';
import { wasm } from './net.ts';
import { type Session, USDC } from './session.ts';

const DAY = 86_400;

export const vaultPolicy = {
  min_advance: USDC,
  min_advance_bps: 5_000,
  max_advance_bps: 8_000,
  max_seller_bps: 2_500,
  max_seller: 250n * USDC,
  max_term_days: 120,
  // Every invoice on these deployments is signed with a TEST key.
  allow_test_keys: true,
};

/**
 * Three times are far shorter than a real pool would use, so that the whole cycle
 * runs in one sitting. A real pool would stop selling cover weeks before the due
 * date, wait about 30 days after it, and then leave holders well over 30 days to
 * claim, since a dispute can last that long.
 */
export const coverRules = {
  allow_test_keys: true,
  cover_bps: 9_000,
  min_advance_bps: 5_000,
  base_rate_bps: 300,
  min_rate_bps: 100,
  max_rate_bps: 1_500,
  on_time_credit_bps: 50,
  late_charge_bps: 400,
  closing: 60,
  wait: 60,
  claim_window: DAY,
  max_term_days: 120,
  max_reserve_bps: 5_000,
  max_party_bps: 1_000,
  max_party: 500n * USDC,
  unnamed_parties: 2,
  min_cover: USDC,
};

/** Seconds a financed invoice must run before a payment counts as history. Zero here; a real passport would ask for weeks. */
export const PASSPORT_MIN_TERM = 0;

export type Market = Required<Pick<Deployment, 'notes' | 'note_wasm_hash' | 'vault' | 'passport' | 'cover'>>;
export const MARKET = ['notes', 'note_wasm_hash', 'vault', 'passport', 'cover'] as const satisfies (keyof Market)[];

const address = (a: string) => Address.fromString(a).toScVal();
const u32 = (n: number) => xdr.ScVal.scvU32(n);
const u64 = (n: number) => nativeToScVal(BigInt(n), { type: 'u64' });
const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });
const flag = (b: boolean) => xdr.ScVal.scvBool(b);
/** The ledger refuses a map whose keys are out of order. */
const struct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(
    Object.entries(fields)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })),
  );

/**
 * The market contracts of this deployment. Deploys those that are missing and
 * writes them down. Someone without the keys of the deployment gets contracts
 * of their own, which are not written down.
 */
export async function market(s: Session, need: (keyof Market)[] = [...MARKET]): Promise<Market> {
  const { net, d } = s;
  const m: Partial<Market> = s.hasKeys ? Object.fromEntries(MARKET.map((k) => [k, d[k]])) : {};
  const missing = need.filter((k) => !m[k]);
  if (!missing.length) return m as Market;

  const deployer = await net.fund(s.keys.account('deployer'));
  const registry = address(d.registry);
  if (missing.includes('notes') || missing.includes('note_wasm_hash')) {
    m.note_wasm_hash = (await net.upload(deployer, wasm('pledge_note'))).toString('hex');
    m.notes = await net.deploy(deployer, wasm('pledge_notes'), [
      registry,
      xdr.ScVal.scvBytes(Buffer.from(m.note_wasm_hash, 'hex')),
    ]);
  }
  if (missing.includes('vault')) {
    const p = vaultPolicy;
    m.vault = await net.deploy(deployer, wasm('pledge_vault'), [
      struct({
        registry,
        asset: address(d.tokens.USDC),
        allow_test_keys: flag(p.allow_test_keys),
        min_advance: i128(p.min_advance),
        min_advance_bps: u32(p.min_advance_bps),
        max_advance_bps: u32(p.max_advance_bps),
        max_seller_bps: u32(p.max_seller_bps),
        max_seller: i128(p.max_seller),
        max_term_days: u32(p.max_term_days),
      }),
    ]);
  }
  if (missing.includes('passport')) {
    // Versions 1 and 2 of the register recorded the hash of "URP" for every foreign buyer, so that reference is nobody's history.
    m.passport = await net.deploy(deployer, wasm('pledge_passport'), [
      registry,
      xdr.ScVal.scvBytes(Buffer.from(s.hashId('URP'))),
      u64(PASSPORT_MIN_TERM),
    ]);
  }
  if (missing.includes('cover')) {
    const r = coverRules;
    m.cover = await net.deploy(deployer, wasm('pledge_cover'), [
      struct({
        registry,
        passport: address(m.passport!),
        asset: address(d.tokens.USDC),
        allow_test_keys: flag(r.allow_test_keys),
        cover_bps: u32(r.cover_bps),
        min_advance_bps: u32(r.min_advance_bps),
        base_rate_bps: u32(r.base_rate_bps),
        min_rate_bps: u32(r.min_rate_bps),
        max_rate_bps: u32(r.max_rate_bps),
        on_time_credit_bps: u32(r.on_time_credit_bps),
        late_charge_bps: u32(r.late_charge_bps),
        closing: u64(r.closing),
        wait: u64(r.wait),
        claim_window: u64(r.claim_window),
        max_term_days: u32(r.max_term_days),
        max_reserve_bps: u32(r.max_reserve_bps),
        max_party_bps: u32(r.max_party_bps),
        max_party: i128(r.max_party),
        unnamed_parties: u32(r.unnamed_parties),
        min_cover: i128(r.min_cover),
      }),
    ]);
  }
  if (s.hasKeys) saveDeployment({ ...loadDeployment(net.name), ...m });
  return m as Market;
}

/** Rules as a result file can hold them. */
export const plain = <T extends object>(rules: T) =>
  JSON.parse(JSON.stringify(rules, (_, v) => (typeof v === 'bigint' ? Number(v) : v))) as {
    [K in keyof T]: T[K] extends bigint ? number : T[K];
  };
