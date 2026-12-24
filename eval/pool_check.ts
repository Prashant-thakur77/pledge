// A separate financing contract, contracts/example-pool, uses the register.
// It finances one invoice, and is refused on another that was already taken.
// Usage: node eval/pool_check.ts [local|testnet]
import { existsSync } from 'node:fs';
import { Address, Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { Level, explorerLink, registryError, toHex, utf8 } from '@pledge/sdk';
import { loadDeployment, saveDeployment } from '../scripts/lib/deployment.ts';
import { Net, call, networkArg, root, wasm, writeResult } from '../scripts/lib/net.ts';
import { Session, USDC, usdc } from '../scripts/lib/session.ts';

const s = new Session(networkArg());
const { net, d } = s;
const token = d.tokens.USDC;
const steps: { step: string; outcome: string; hash: string; link?: string }[] = [];
function log(step: string, outcome: string, hash: string) {
  steps.push({ step, outcome, hash, ...(net.name === 'testnet' && { link: explorerLink('tx', hash) }) });
  console.log(`${outcome.padEnd(20)} ${step}  ${hash}`);
}
const address = (a: string) => Address.fromString(a).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });

// The pool's manager is an ordinary account. The register gives it no rights.
const manager = await s.fund(s.keys.account('factorB'), 25n * USDC);
const factorA = await s.fund(s.keys.account('factorA'), 20n * USDC);
const buyer = await s.fund(s.keys.account('buyer'), 20n * USDC);
const seller = await s.fund(Keypair.random());
const me = seller.publicKey();
const desk = s.as(seller);
// Only its manager can use a pool, so anyone else gets a new one.
const known = s.hasKeys ? d.example_pool : undefined;
// Without a Rust build, use the code that testnet runs.
const code = () => existsSync(`${root}target/wasm32v1-none/release/example_pool.wasm`)
  ? wasm('example_pool') : new Net('testnet').server.getContractWasmByContractId(loadDeployment('testnet').example_pool!);
const pool = known ?? await net.deploy(manager, Buffer.from(await code()), [manager.publicKey(), d.registry, token].map(address));
if (s.hasKeys && !known) saveDeployment({ ...loadDeployment(net.name), example_pool: pool });
const money = () => net.balance(token, pool, manager.publicKey());
if (await money() < 15n * USDC) {
  await net.submit(manager, call(token, 'transfer', address(manager.publicKey()), address(pool), i128(15n * USDC)));
}

const expires = BigInt(Math.floor(Date.now() / 1000) + 30 * 86_400);
async function invoice(number: string) {
  const document = await s.testInvoice(seller, 897.62, `${number}-${Date.now()}`);
  const evidence = { tag: 'IndiaQr' as const, values: [utf8(document)] as const };
  return (await s.send(desk.register({ seller: me, evidence, due: expires }))).value;
}
const offerTo = (key: Uint8Array, financier: string) =>
  s.send(desk.ask({ seller: me, key, ask: { token, min_advance: 1n, expires, financier } }));
const finance = (key: Uint8Array, advance: bigint) =>
  call(pool, 'finance', xdr.ScVal.scvBytes(Buffer.from(key)), i128(advance));
const attempt = (op: xdr.Operation) => net.simulate(manager.publicKey(), op);
async function refused(op: xdr.Operation, name: string) {
  const error = registryError(await attempt(op).then(() => 'accepted', (e) => e as Error));
  if (error?.name !== name) throw new Error(`expected ${name}, got ${error?.name}`);
  return error.code;
}

// 1. The pool finances an invoice that names it, and the buyer pays the pool.
const first = await invoice('POOL');
await offerTo(first, pool);
const advance = (await desk.quote_max_advance({ key: first, token })).result.unwrap();
const valid = await attempt(finance(first, advance));
const inflated = finance(first, advance * 2n);
log('The pool is asked for twice the advance', 'AmountExceedsSigned',
  (await net.submitRefused(manager, inflated, valid, await refused(inflated, 'AmountExceedsSigned'))).hash);
log(`The pool takes the invoice and pays ${usdc(advance)} USDC`, 'FINANCED', (await net.submit(manager, finance(first, advance))).hash);
if ((await desk.owner_of({ key: first })).result !== pool) throw new Error('the pool does not own the invoice');
const before = await money();
const { owed } = (await desk.record({ key: first })).result!;
const paid = await s.send(s.as(buyer).pay({ payer: buyer.publicKey(), key: first, amount: owed, token }));
if (await money() !== before + owed) throw new Error('the payment did not reach the pool');
log(`The buyer pays ${usdc(owed)} USDC, which goes to the pool`, 'PAID', paid.hash);

// 2. The seller promises a second invoice to the pool, then sells it elsewhere.
const second = await invoice('TWICE');
await offerTo(second, pool);
const before2 = await attempt(finance(second, advance));
await offerTo(second, factorA.publicKey());
const taken = await s.send(s.as(factorA).pledge({ factor: factorA.publicKey(), key: second, advance, token, min_level: Level.GovSigned }));
log('A financier takes a second invoice directly', 'PLEDGED', taken.hash);
const held = await money();
const late = finance(second, advance);
log('The pool is asked to finance that invoice too', 'AlreadyPledged',
  (await net.submitRefused(manager, late, before2, await refused(late, 'AlreadyPledged'))).hash);
if (await money() !== held) throw new Error('the refused call moved money');

writeResult(net.name === 'testnet' ? 'example_pool' : 'example_pool_local', {
  network: net.name, registry: d.registry, pool, label: 'EXAMPLE contract, written for this project',
  invoices: [toHex(first), toHex(second)], pool_money_moved_by_refusals: 0, steps,
});
