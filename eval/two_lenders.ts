// One invoice, two lending apps. First each app keeps only its own list, and
// both pay. Then the same code also takes the invoice in the register, and the
// second app is refused. That invoice stays unpaid, so anybody can ask again and get the same refusal.
// Then the buyer pays another invoice, and a third is bought back.
// The apps are contracts/example-lender, written for this project as an EXAMPLE.
// Usage: node eval/two_lenders.ts [local|testnet]
import { Keypair, scValToNative } from '@stellar/stellar-sdk';
import { explorerLink, registryError, toHex, utf8 } from '@pledge/sdk';
import { address, bytes, i128 } from '../scripts/lib/contract.ts';
import { notForVisitors } from '../scripts/lib/deployment.ts';
import { fill, lenders, lenderTerms } from '../scripts/lib/lenders.ts';
import { call, networkArg, writeResult } from '../scripts/lib/net.ts';
import { Session, USDC, usdc } from '../scripts/lib/session.ts';

const s = new Session(networkArg());
const { net, d } = s;
const token = d.tokens.USDC;
const apps = await lenders(s);
if (s.hasKeys) await fill(s, apps, 50n * USDC);

const seller = await s.fund(Keypair.random(), USDC);
const buyer = await s.fund(Keypair.random(), 20n * USDC);
const me = seller.publicKey();
const desk = s.as(seller);

const steps: { part: string; step: string; outcome: string; hash: string; link?: string }[] = [];
let part = 'without';
function log(step: string, outcome: string, hash: string) {
  steps.push({ part, step, outcome, hash, ...(net.name === 'testnet' && { link: explorerLink('tx', hash) }) });
  console.log(`${outcome.padEnd(16)} ${step}  ${hash}`);
}
/** The seller accepts any advance here: the app always offers the most that the register allows. */
const sell = (app: string, key: Uint8Array) => call(app, 'sell', address(me), bytes(key), i128(1n));
const cash = (who: string) => net.balance(token, who, me);
const same = (what: string, a: bigint, b: bigint) => {
  if (a !== b) throw new Error(`${what}: ${usdc(a)} USDC, expected ${usdc(b)}`);
};
async function invoice(number: string) {
  const document = await s.testInvoice(seller, 412.5, `${number}-${Date.now()}`);
  const due = BigInt(Math.floor(Date.now() / 1000) + 60 * 86_400);
  return (await s.send(desk.register({ seller: me, evidence: { tag: 'IndiaQr', values: [utf8(document)] }, due })))
    .value;
}
/** Sells to an app and returns what it paid. */
async function sold(app: string, key: Uint8Array) {
  const [before, held] = [await cash(app), await cash(me)];
  const done = await net.submit(seller, sell(app, key));
  const paid = scValToNative(done.returnValue!) as bigint;
  same('the app paid', before - (await cash(app)), paid);
  same('the seller got', (await cash(me)) - held, paid);
  return { paid, hash: done.hash };
}

// 1. Without the register.
const first = await invoice('ALONE');
const [a, b] = apps.alone;
const one = await sold(a, first);
log(`App A finds a genuine invoice that is not on its list, and pays ${usdc(one.paid)} USDC`, 'PAID', one.hash);
const two = await sold(b, first);
log(`App B finds the same, and pays ${usdc(two.paid)} USDC for the same invoice`, 'PAID AGAIN', two.hash);

// 2. The same code with the register.
part = 'with';
const second = await invoice('SHARED');
const [c, e] = apps.shared;
const allowed = await net.simulate(me, sell(e, second));
const three = await sold(c, second);
if ((await desk.owner_of({ key: second })).result !== c) throw new Error('the register does not name app A');
log(`App A takes the invoice in the register and pays ${usdc(three.paid)} USDC`, 'PAID', three.hash);
const [kept, got] = [await cash(e), await cash(me)];
const error = registryError(
  await net.simulate(me, sell(e, second)).then(
    () => 'accepted',
    (x: unknown) => x as Error,
  ),
);
if (error?.name !== 'AlreadyPledged') throw new Error(`expected AlreadyPledged, got ${error?.name}`);
const refused = await net.submitRefused(seller, sell(e, second), allowed, error.code);
same('the refused app', await cash(e), kept);
same('the refused seller', await cash(me), got);
log('App B asks for the same invoice, and its payment is undone', 'AlreadyPledged', refused.hash);

// 3. The buyer pays another invoice, and the money is shared out.
part = 'paid';
const third = await invoice('PAID');
const four = await sold(c, third);
same('the advance for the same amount', four.paid, three.paid);
log(`App A buys another invoice and pays ${usdc(four.paid)} USDC`, 'PAID', four.hash);
const { owed } = (await desk.record({ key: third })).result!;
const [till, purse] = [await cash(c), await cash(me)];
const paid = await net.submit(buyer, call(c, 'pay', address(buyer.publicKey()), bytes(third)));
const rest = scValToNative(paid.returnValue!) as bigint;
same('the seller got the rest', (await cash(me)) - purse, rest);
same('app A got its advance and fee', (await cash(c)) - till, owed - rest);
const fee = owed - four.paid - rest;
log(
  `The buyer pays ${usdc(owed)} USDC: ${usdc(rest)} to the seller, the advance and the fee for one day to app A`,
  'SETTLED',
  paid.hash,
);

// 4. A seller whose buyer is late buys the invoice back.
part = 'back';
const fourth = await invoice('BACK');
const five = await sold(c, fourth);
log(`App A buys a third invoice and pays ${usdc(five.paid)} USDC`, 'PAID', five.hash);
const back = await net.submit(seller, call(c, 'buy_back', bytes(fourth)));
if ((await desk.owner_of({ key: fourth })).result !== me) throw new Error('the seller did not get the invoice back');
log(`The seller returns the advance with the fee for one day and holds the invoice again`, 'BOUGHT BACK', back.hash);

// The refused invoice stays unpaid, so that anybody can repeat the refusal.
if (s.hasKeys) notForVisitors(net.name, me);
const units = (n: bigint) => Number(n) / 1e7;
writeResult(net.name === 'testnet' ? 'two_lenders' : 'two_lenders_local', {
  network: net.name,
  registry: d.registry,
  apps,
  label: 'EXAMPLE contracts, written for this project',
  invoices: { without: toHex(first), with: toHex(second), paid: toHex(third), bought_back: toHex(fourth) },
  terms: { fee_percent_for_30_days: lenderTerms.fee_bps / 100, max_advance_usdc: units(lenderTerms.max_advance) },
  without: { paid_usdc: units(one.paid + two.paid), invoices: 1 },
  with: { paid_usdc: units(three.paid), refused_moved_usdc: 0 },
  deal: { owed_usdc: units(owed), advance_usdc: units(four.paid), fee_usdc: units(fee), rest_usdc: units(rest) },
  steps,
});
