// What each operation costs: instructions, and the fee that was charged.
// Usage: node eval/costs.ts [local|testnet]
import { randomBytes } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { Jurisdiction, Level, checkDigit, utf8 } from '@pledge/sdk';
import { testGstin, testQr } from '../scripts/lib/invoices.ts';
import { networkArg, send, wasm, writeResult } from '../scripts/lib/net.ts';
import { Session, USDC } from '../scripts/lib/session.ts';

const s = Session.withKeys(networkArg());
const token = s.d.tokens.USDC;
const seller = await s.fund(Keypair.random());
const buyer = await s.fund(s.keys.account('buyer'), 20n * USDC);
const factor = await s.fund(s.keys.account('factorA'), 20n * USDC);
const [asSeller, asBuyer, asFactor] = [s.as(seller), s.as(buyer), s.as(factor)];
const limit = await s.net.instructionLimit();

const operations: Record<string, object> = {};
async function measure<T>(name: string, pending: Parameters<typeof send<T>>[0]) {
  const { value, instructions, fee, hash } = await s.send<T>(pending);
  operations[name] = {
    instructions,
    percent_of_limit: Number(((100 * instructions) / limit).toFixed(2)),
    fee_xlm: fee / 1e7,
    tx: hash,
  };
  return value;
}

const gstin = testGstin();
const issuer = `${Date.now()}`.padStart(14, '0');
await s.bind(seller, Jurisdiction.India, gstin);
await s.bind(seller, Jurisdiction.Brazil, issuer);
const due = BigInt(Math.floor(Date.now() / 1000) + 60 * 86_400);
const text = testQr(
  {
    sellerGstin: gstin,
    buyerGstin: testGstin(),
    number: `C-${Date.now()}`,
    total: 900,
    issued: new Date(Date.now() - 3 * 86_400_000),
  },
  s.keys.testInvoiceKey,
);
const key = await measure(
  'register_india',
  asSeller.register({
    seller: seller.publicKey(),
    evidence: { tag: 'IndiaQr', values: [utf8(text)] },
    due,
  }),
);
const body = `352401${issuer}550010000000011${'12345678'}`;
await measure(
  'register_brazil',
  asSeller.register({
    seller: seller.publicKey(),
    due,
    evidence: {
      tag: 'BrazilNfe',
      values: [{ chave: utf8(body + checkDigit(body)), buyer_ref: randomBytes(32), face: 100_000n }],
    },
  }),
);
await measure(
  'ack',
  asBuyer.ack({
    buyer: buyer.publicKey(),
    claim: { seller: seller.publicKey(), invoice_ref: randomBytes(32), face: 1000n, currency: 'USD', due },
  }),
);
await measure(
  'ask',
  asSeller.ask({
    seller: seller.publicKey(),
    key,
    ask: { token, min_advance: 1n, expires: due, financier: null },
  }),
);
const advance = (await asFactor.quote_max_advance({ key, token })).result.unwrap();
await measure(
  'pledge',
  asFactor.pledge({ factor: factor.publicKey(), key, advance, token, min_level: Level.GovSigned }),
);
await measure('pay_part', asBuyer.pay({ payer: buyer.publicKey(), key, amount: USDC, token }));
await measure('pay_rest', asBuyer.pay({ payer: buyer.publicKey(), key, amount: 20n * USDC, token }));
await measure('bump', asBuyer.bump({ key }));

console.log(
  JSON.stringify(
    writeResult(s.net.name === 'testnet' ? 'costs' : 'costs_local', {
      network: s.net.name,
      tx_instruction_limit: limit,
      wasm_bytes: wasm('pledge_registry').length,
      operations,
    }),
    null,
    1,
  ),
);
