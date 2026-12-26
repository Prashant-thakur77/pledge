// The seller hides its customer in the project's own register. The proof takes the place of the invoice,
// the ledger is searched for the customer, and the invoice is refused when it comes back with its QR code.
// Then one financier takes it and a second one is refused. It stays unpaid, so anybody can repeat that refusal.
// Needs version 3 of the register or later.
// Usage: node eval/hidden_sale.ts [local|testnet]
import { Keypair, type rpc } from '@stellar/stellar-sdk';
import { type Evidence, Level, explorerLink, hiddenBuyerRef, parseIndiaQr, toHex, utf8 } from '@pledge/sdk';
import { newBlind, proveIndiaQr } from '../packages/prover/dist/index.js';
import { notForVisitors } from '../scripts/lib/deployment.ts';
import { TEST_KID, testGstin } from '../scripts/lib/invoices.ts';
import { networkArg, writeResult } from '../scripts/lib/net.ts';
import { Session, USDC, usdc } from '../scripts/lib/session.ts';

const s = Session.withKeys(networkArg('testnet'));
const { net, d } = s;
const token = d.tokens.USDC;
const seller = await s.fund(Keypair.random(), USDC);
const [first, second] = [await s.fund(Keypair.random(), 10n * USDC), await s.fund(Keypair.random(), 10n * USDC)];
const desk = s.as(seller);
const me = seller.publicKey();
const version = (await desk.version()).result;
if (version < 3) throw new Error(`the register is version ${version} and takes no proofs`);

const steps: { step: string; outcome: string; hash: string; link?: string }[] = [];
function log(step: string, outcome: string, hash: string) {
  steps.push({ step, outcome, hash, ...(net.name === 'testnet' && { link: explorerLink('tx', hash) }) });
  console.log(`${outcome.padEnd(18)} ${step}  ${hash}`);
}

const buyerGstin = testGstin();
const document = await s.testInvoice(seller, 612.4, `HIDDEN-${Date.now()}`, buyerGstin);
const invoice = parseIndiaQr(document);
const { modulus } = (await desk.gov_key({ kid: utf8(TEST_KID) })).result!;
const blind = newBlind();
const proof = await proveIndiaQr(document, { modulus, idSalt: Buffer.from(d.id_salt, 'hex'), blind });

const due = BigInt(Math.floor(Date.now() / 1000) + 60 * 86_400);
const register = (evidence: Evidence) => ({ seller: me, evidence, due });
const allowed: rpc.Api.SimulateTransactionSuccessResponse = net.success(await desk.register(register(proof)));
const { hash, value: key } = await s.send(desk.register(register(proof)));
if (toHex(key) !== toHex(invoice.key)) throw new Error('the proof gave another key than the QR code');
log('The seller registers the invoice by its proof', 'REGISTERED', hash);

const sent = await net.server.getTransaction(hash);
if (sent.status !== 'SUCCESS') throw new Error(hash);
const onLedger = Buffer.concat(
  [sent.envelopeXdr, sent.resultMetaXdr, sent.resultXdr].map((part) => Buffer.from(part.toXdr())),
);
for (const secret of [
  utf8(buyerGstin),
  s.hashId(buyerGstin),
  utf8(invoice.sellerGstin),
  utf8(invoice.documentNumber),
  utf8(invoice.irn),
])
  if (onLedger.includes(Buffer.from(secret))) throw new Error('the transaction shows a private value');
const record = (await desk.record({ key })).result!;
if (toHex(record.buyer_ref) !== toHex(hiddenBuyerRef(blind, buyerGstin))) throw new Error('the buyer is not hidden');

const again = await net.submitRefused(
  seller,
  net.callOp(desk, 'register', register({ tag: 'IndiaQr', values: [utf8(document)] })),
  allowed,
  1,
);
log('The seller brings the same invoice again, this time with its QR code', 'AlreadyRegistered', again.hash);

const ask = { token, min_advance: USDC, expires: due, financier: null };
await s.send(desk.ask({ seller: me, key, ask }));
const [a, b] = [s.as(first), s.as(second)];
const advance = ((await a.quote_max_advance({ key, token })).result.unwrap() * 9n) / 10n;
const take = (who: Keypair) => ({ factor: who.publicKey(), key, advance, token, min_level: Level.GovSigned });
const similar = net.success(await b.pledge(take(second)));
const sale = await s.send(a.pledge(take(first)));
log(
  `Financier A takes it and pays ${usdc(advance)} USDC, without knowing the buyer from the ledger`,
  'PAID',
  sale.hash,
);
const refusal = await net.submitRefused(second, net.callOp(b, 'pledge', take(second)), similar, 2);
log('Financier B tries the same invoice', 'AlreadyPledged', refusal.hash);

notForVisitors(net.name, me);
writeResult(net.name === 'testnet' ? 'hidden_sale' : 'hidden_sale_local', {
  network: net.name,
  registry: d.registry,
  version,
  invoice: toHex(key),
  advance_usdc: Number(advance) / 1e7,
  steps,
});
// The prover keeps its thread.
process.exit(0);
