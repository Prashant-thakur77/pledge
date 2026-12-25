// Puts test USDC into the cover pool or the vault so that visitors' invoices fit
// their rules: both lend or risk only a share of what they hold on one seller.
// Each deposit comes from a new account whose key is not kept, so the money stays in.
// Usage: node scripts/seed-market.ts <local|testnet> <cover|vault> <usdc>
import { Address, Keypair, nativeToScVal, scValToNative } from '@stellar/stellar-sdk';
import { loadDeployment, saveDeployment } from './lib/deployment.ts';
import { call, networkArg } from './lib/net.ts';
import { Session, USDC, usdc } from './lib/session.ts';

/** A new testnet account holds enough XLM to buy about this much test USDC. */
const PER_ACCOUNT = 800n * USDC;

const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });

const s = new Session(networkArg());
const pool = process.argv[3];
const amount = BigInt(Number(process.argv[4])) * USDC;
if (pool !== 'cover' && pool !== 'vault') throw new Error('Name the contract to put money into: cover or vault.');
const contract = s.d[pool];
if (!contract) throw new Error(`No ${pool} in this deployment. Run node scripts/deploy-market.ts ${s.net.name} first.`);

for (let left = amount; left > 0n;) {
  const part = left < PER_ACCOUNT ? left : PER_ACCOUNT;
  const depositor = await s.fund(Keypair.random(), part);
  const me = Address.fromString(depositor.publicKey()).toScVal();
  // Others may move the price of a share a little in between; more than 1% stops the deposit.
  const least =
    ((scValToNative(
      (await s.net.simulate(depositor.publicKey(), call(contract, 'preview_deposit', i128(part)))).result!.retval,
    ) as bigint) *
      99n) /
    100n;
  const { hash } = await s.net.submit(depositor, call(contract, 'deposit', me, i128(part), me, i128(least)));
  left -= part;
  // Written after each deposit, so that a stop half way loses no record of one.
  const d = loadDeployment(s.net.name);
  const before = d[`${pool}_seed`];
  d[`${pool}_seed`] = {
    usdc: usdc(BigInt(Math.round(Number(before?.usdc ?? 0) * 1e7)) + part),
    txs: [...(before?.txs ?? []), hash],
    at: new Date().toISOString(),
  };
  saveDeployment(d);
  console.log(`Deposited ${usdc(part)} USDC into the ${pool} ${contract}: ${hash}`);
}
