// Prepares the standing invoices that the site checks live. Safe to run again.
// Usage: node scripts/seed.ts [local|testnet]
import { writeFileSync } from 'node:fs';
import { Jurisdiction, Level, fromHex, parseIndiaQr, toHex, utf8 } from '@pledge/sdk';
import { loadDeployment, saveDeployment } from './lib/deployment.ts';
import { testGstin, testQr } from './lib/invoices.ts';
import { networkArg, read, root } from './lib/net.ts';
import { Session, USDC } from './lib/session.ts';

const s = Session.withKeys(networkArg());
const token = s.d.tokens.USDC;
const seller = await s.fund(s.keys.account('seller'));
const factorA = await s.fund(s.keys.account('factorA'), 20n * USDC);
const factorB = await s.fund(s.keys.account('factorB'), 20n * USDC);
// Visitors receive 25 USDC each from here.
await s.fund(s.keys.account('treasury'), (s.net.name === 'local' ? 5_000n : 20_000n) * USDC);
// Receives the payments for checks.
await s.fund(s.keys.account('payee'));
const me = seller.publicKey();
const desk = s.as(seller);

const previous = s.d.showcase;
const gstin = previous?.seller_gstin ?? testGstin();
if (!previous) await s.bind(seller, Jurisdiction.India, gstin);
const qr = (text: string) => ({ tag: 'IndiaQr' as const, values: [utf8(text)] as const });

const sample = parseIndiaQr(read('fixtures/in/nic_published_sample.jwt').toString());
if (!(await desk.record({ key: sample.key })).result) {
  await s.bind(seller, Jurisdiction.India, sample.sellerGstin);
  await s.send(
    desk.register({
      seller: me,
      evidence: qr(read('fixtures/in/nic_published_sample.jwt').toString().trim()),
      due: 0n,
    }),
  );
}

/** Registers an invoice that only factor A may take. */
async function standing(number: string): Promise<{ key: string; document: string }> {
  const document = testQr(
    {
      sellerGstin: gstin,
      buyerGstin: testGstin(),
      number,
      total: 897.62,
      issued: new Date(Date.now() - 3 * 86_400_000),
    },
    s.keys.testInvoiceKey,
  );
  const due = BigInt(Math.floor(Date.now() / 1000) + 60 * 86_400);
  const key = (await s.send(desk.register({ seller: me, evidence: qr(document), due }))).value;
  const ask = { token, min_advance: 1n, expires: due + 305n * 86_400n, financier: factorA.publicKey() };
  await s.send(desk.ask({ seller: me, key, ask }));
  await s.send(desk.bump({ key }));
  return { key: toHex(key), document };
}

const usable = async (key: string | undefined, free: boolean) =>
  key !== undefined &&
  (await desk.is_free({ key: fromHex(key) })).result === free &&
  (await desk.record({ key: fromHex(key) })).result !== undefined;

let free = previous?.free;
if (!free || !(await usable(free.key, true))) free = await standing(`SHOW-${Date.now()}`);
let taken = previous?.taken;
if (!taken || !(await usable(taken.key, false))) {
  taken = await standing(`TAKEN-${Date.now()}`);
  const key = fromHex(taken.key);
  const advance = (await desk.quote_max_advance({ key, token })).result.unwrap();
  await s.send(s.as(factorA).pledge({ factor: factorA.publicKey(), key, advance, token, min_level: Level.GovSigned }));
}
saveDeployment({
  ...loadDeployment(s.net.name),
  showcase: { seller_gstin: gstin, free, taken, factor_a: factorA.publicKey(), factor_b: factorB.publicKey() },
});
console.log(`Standing invoices: free ${free.key.slice(0, 12)}, taken ${taken.key.slice(0, 12)}`);

// Applications for the underwriter agent, made from the same invoices.
if (s.net.name === 'testnet') {
  const [header, payload, signature] = free.document.split('.') as [string, string, string];
  const raised = Buffer.from(payload, 'base64url').toString().replace('897.62', '997.62');
  const unknown = testQr(
    {
      sellerGstin: gstin,
      buyerGstin: testGstin(),
      number: 'NOT-REGISTERED',
      total: 640,
      issued: new Date(Date.now() - 3 * 86_400_000),
    },
    s.keys.testInvoiceKey,
  );
  const batch = [
    { name: 'Genuine invoice, fair advance', document: free.document, advance: 7 },
    { name: 'Same invoice, inflated advance', document: free.document, advance: 15.83 },
    {
      name: 'Amount changed after signing',
      document: [header, Buffer.from(raised).toString('base64url'), signature].join('.'),
      advance: 7,
    },
    { name: 'Invoice that another financier holds', document: taken.document, advance: 7 },
    { name: 'Invoice that nobody registered', document: unknown, advance: 5 },
  ].map((a) => ({ name: a.name, seller: me, document: a.document, advance: a.advance }));
  writeFileSync(`${root}fixtures/batch.json`, `${JSON.stringify(batch, null, 2)}\n`);
}
