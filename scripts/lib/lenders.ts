// The EXAMPLE lending apps: two that keep only their own list, and two running
// the same code that also take each invoice in the register.
import { Address, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { type Deployment, loadDeployment, saveDeployment } from './deployment.ts';
import { call, wasm } from './net.ts';
import { type Session, USDC } from './session.ts';

/** 1% of the advance for 30 days, and at most 10 USDC on one invoice, so that one visitor cannot empty an app. */
export const lenderTerms = { fee_bps: 100, max_advance: 10n * USDC };

export type Lenders = NonNullable<Deployment['lenders']>;
export const address = (a: string) => Address.fromString(a).toScVal();
export const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });

/** The four apps of this deployment. Deploys them if they are missing and writes them down. */
export async function lenders(s: Session): Promise<Lenders> {
  const { net, d } = s;
  if (d.lenders) return d.lenders;
  if (!s.hasKeys) throw new Error(`Nobody has deployed the lending apps on ${net.name}.`);
  const manager = await net.fund(s.keys.account('treasury'));
  const deploy = (shared: boolean) =>
    net.deploy(manager, wasm('example_lender'), [
      xdr.ScVal.scvMap(
        (
          [
            ['fee_bps', xdr.ScVal.scvU32(lenderTerms.fee_bps)],
            ['manager', address(manager.publicKey())],
            ['max_advance', i128(lenderTerms.max_advance)],
            ['register', address(d.registry)],
            ['shared', xdr.ScVal.scvBool(shared)],
            ['token', address(d.tokens.USDC)],
          ] as const
        ).map(([key, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(key), val })),
      ),
    ]);
  const made: Lenders = {
    alone: [await deploy(false), await deploy(false)],
    shared: [await deploy(true), await deploy(true)],
  };
  saveDeployment({ ...loadDeployment(net.name), lenders: made });
  return made;
}

/** Brings the cash of every app up to `amount` from the demo treasury. */
export async function fill(s: Session, apps: Lenders, amount: bigint) {
  const { net, d } = s;
  const treasury = s.keys.account('treasury');
  for (const app of [...apps.alone, ...apps.shared]) {
    const missing = amount - (await net.balance(d.tokens.USDC, app, treasury.publicKey()));
    if (missing <= 0n) continue;
    if (net.name === 'local') await s.fund(treasury, missing);
    await net.submit(
      treasury,
      call(d.tokens.USDC, 'transfer', address(treasury.publicKey()), address(app), i128(missing)),
    );
  }
}
