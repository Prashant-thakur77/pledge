// M6: one invoice, offered three times. Prints a transaction for every step.
// The amounts follow a court filing by prosecutors in the First Brands case, as
// the press reported it. The parties are stand-ins and the invoice is signed
// with a TEST key.
// Without the keys of the deployment, the public demo service links the seller and signs the invoice.
// Usage: node eval/replay.ts [local|testnet] [record]
// `record` keeps a testnet run as the published one, eval/results/replay.json.
import { Keypair } from '@stellar/stellar-sdk';
import { Jurisdiction, Level, explorerLink, parseIndiaQr, registryError, toHex, utf8 } from '@pledge/sdk';
import { networkArg, read, writeResult } from '../scripts/lib/net.ts';
import { Session, USDC, usdc } from '../scripts/lib/session.ts';

const s = new Session(networkArg());
const { net, d } = s;
const token = d.tokens.USDC;
const steps: { step: string; outcome: string; hash: string; link?: string }[] = [];
function log(step: string, outcome: string, hash: string) {
  const link = net.name === 'testnet' ? { link: explorerLink('tx', hash) } : {};
  steps.push({ step, outcome, hash, ...link });
  console.log(`${outcome.padEnd(22)} ${step}\n${' '.repeat(23)}${link.link ?? hash}`);
}

const seller = await s.fund(Keypair.random());
const buyer = await s.fund(s.keys.account('buyer'), 20n * USDC);
const factorA = await s.fund(s.keys.account('factorA'), 20n * USDC);
const factorB = await s.fund(s.keys.account('factorB'), 20n * USDC);

// 1. The genuine government signature on the sample that NIC publishes.
const sample = read('fixtures/in/nic_published_sample.jwt').toString().trim();
const genuine = parseIndiaQr(sample);
const asSeller = s.as(seller);
const qr = (text: string) => ({ tag: 'IndiaQr' as const, values: [utf8(text)] as const });
let government: string;
{
  const known = (await asSeller.record({ key: genuine.key })).result;
  if (known) {
    government = 'already registered';
    console.log('The government sample is already registered here.');
  } else {
    await s.bind(seller, Jurisdiction.India, genuine.sellerGstin);
    const { hash } = await s.send(asSeller.register({ seller: seller.publicKey(), evidence: qr(sample), due: 0n }));
    government = hash;
    log('Register the published government-signed sample', 'VERIFIED ON-CHAIN', hash);
  }
}

// 2. A synthetic invoice worth 897.62 rupees in every later step.
const text = await s.testInvoice(seller, 897.62, `FB-${Date.now()}`);
const invoice = parseIndiaQr(text);
const registerCall = { seller: seller.publicKey(), evidence: qr(text), due: BigInt(invoice.issued + 60 * 86_400) };

// Change one character of the signed part.
const at = text.indexOf('.') + 40;
const forged = text.slice(0, at) + (text[at] === 'A' ? 'B' : 'A') + text.slice(at + 1);
{
  const good = await asSeller.register(registerCall);
  const bad = { ...registerCall, evidence: qr(forged) };
  expectError(await asSeller.register(bad), 'BadGovSignature');
  const { hash } = await net.submitRefused(seller, net.callOp(asSeller, 'register', bad), net.success(good), 3);
  log('Register the invoice with one changed character', 'BadGovSignature', hash);
}
const registered = await s.send(asSeller.register(registerCall));
log('Register the original invoice', 'REGISTERED', registered.hash);
const key = registered.value;
const ask = { token, min_advance: 1n, expires: BigInt(Math.floor(Date.now() / 1000) + 86_400), financier: null };
await s.send(asSeller.ask({ seller: seller.publicKey(), key, ask }));

const quote = (await asSeller.quote_max_advance({ key, token })).result.unwrap();
const pledgeBy = (who: Keypair, advance: bigint) => ({
  factor: who.publicKey(),
  key,
  advance,
  token,
  min_level: Level.GovSigned,
});
const [a, b] = [s.as(factorA), s.as(factorB)];
const validA = await a.pledge(pledgeBy(factorA, quote));
const validB = await b.pledge(pledgeBy(factorB, quote));

// First attempt: the advance is sized for 17,826.26 instead of 8,976.24.
const inflated = (quote * 1_782_626n) / 897_624n;
{
  const args = pledgeBy(factorA, inflated);
  expectError(await a.pledge(args), 'AmountExceedsSigned');
  const { hash } = await net.submitRefused(factorA, net.callOp(a, 'pledge', args), net.success(validA), 7);
  log(`Financier A asks for ${usdc(inflated)} USDC on an inflated amount`, 'AmountExceedsSigned', hash);
}
// Second attempt: the signed amount.
const pledged = await s.send(a.pledge(pledgeBy(factorA, quote)));
log(`Financier A locks the invoice and pays ${usdc(quote)} USDC in one transaction`, 'PLEDGED', pledged.hash);
// Third attempt: another financier.
{
  const args = pledgeBy(factorB, quote);
  expectError(await b.pledge(args), 'AlreadyPledged');
  const { hash } = await net.submitRefused(factorB, net.callOp(b, 'pledge', args), net.success(validB), 2);
  log('Financier B tries to finance the same invoice', 'AlreadyPledged', hash);
}
const owed = pledged.value.owed;
const paid = await s.send(s.as(buyer).pay({ payer: buyer.publicKey(), key, amount: owed, token }));
log(`The buyer pays ${usdc(owed)} USDC, which goes to Financier A`, 'PAID', paid.hash);

if (net.name === 'local' || process.argv.includes('record'))
  writeResult(net.name === 'testnet' ? 'replay' : 'replay_local', {
    network: net.name,
    registry: d.registry,
    invoice: toHex(key),
    government_sample: government,
    financing_attempts: 3,
    blocked: 2,
    steps,
  });

function expectError(tx: { result: { isErr(): boolean }; simulation?: unknown }, name: string) {
  const error = registryError((tx.simulation as { error?: string })?.error ?? JSON.stringify(tx.simulation));
  if (error?.name !== name) throw new Error(`expected ${name}, got ${JSON.stringify(error)}`);
}
