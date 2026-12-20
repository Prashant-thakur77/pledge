// Puts test USDC into the cover pool so that visitors can insure invoices: the pool
// sets aside at most half of what it holds for open cover. The depositor is a new
// account whose key is not kept, so the money stays in the pool.
// Usage: node scripts/seed-cover.ts [local|testnet] [usdc=500]
import { Address, Keypair, nativeToScVal } from '@stellar/stellar-sdk';
import { loadDeployment, saveDeployment } from './lib/deployment.ts';
import { call, networkArg } from './lib/net.ts';
import { Session, USDC, usdc } from './lib/session.ts';

const s = new Session(networkArg());
const d = loadDeployment(s.net.name);
if (!d.cover) throw new Error('No cover pool in this deployment. Run node eval/cover_check.ts first.');
const amount = BigInt(Number(process.argv[3] ?? 500)) * USDC;
const depositor = await s.fund(Keypair.random(), amount);
const me = Address.fromString(depositor.publicKey()).toScVal();
const done = await s.net.submit(depositor, call(d.cover, 'deposit', me, nativeToScVal(amount, { type: 'i128' }), me));
d.cover_seed = { depositor: depositor.publicKey(), usdc: usdc(amount), tx: done.hash, at: new Date().toISOString() };
saveDeployment(d);
console.log(`Deposited ${usdc(amount)} USDC into ${d.cover}: ${done.hash}`);
