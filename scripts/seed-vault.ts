// Puts test USDC into the invoice vault so that a visitor's invoice fits its rules:
// the vault lends one seller at most a quarter of what it holds. The depositor is a
// new account whose key is not kept, so the money stays in the vault.
// Usage: node scripts/seed-vault.ts [local|testnet] [usdc=50]
import { Address, Keypair, nativeToScVal } from '@stellar/stellar-sdk';
import { loadDeployment, saveDeployment } from './lib/deployment.ts';
import { call, networkArg } from './lib/net.ts';
import { Session, USDC, usdc } from './lib/session.ts';

const s = new Session(networkArg());
const d = loadDeployment(s.net.name);
if (!d.vault) throw new Error('No vault in this deployment. Run node eval/notes_vault_check.ts first.');
const amount = BigInt(Number(process.argv[3] ?? 50)) * USDC;
const depositor = await s.fund(Keypair.random(), amount);
const me = Address.fromString(depositor.publicKey()).toScVal();
const done = await s.net.submit(depositor, call(d.vault, 'deposit', me, nativeToScVal(amount, { type: 'i128' }), me));
d.vault_seed = { depositor: depositor.publicKey(), usdc: usdc(amount), tx: done.hash, at: new Date().toISOString() };
saveDeployment(d);
console.log(`Deposited ${usdc(amount)} USDC into ${d.vault}: ${done.hash}`);
