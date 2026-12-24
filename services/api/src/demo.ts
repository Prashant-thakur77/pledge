// MOCK helpers for the public demo. They replace two things a visitor cannot
// have: a tax identifier proven to be theirs, and an invoice signed by a
// government. Both refuse identifiers that could belong to a real company.
import { randomInt } from 'node:crypto';
import { Jurisdiction, checkDigit, fromHex, identifierHash, parseChave, parseIndiaQr, toHex } from '@pledge/sdk';
import { nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { testGstin, testQr } from '../../../scripts/lib/invoices.ts';
import { address, i128, invoke, readCall, signerOf, type Submission } from './chain.ts';
import type { Context } from './context.ts';
import { first } from './db.ts';
import type { RelayResult } from './relay.ts';

/** Enough for several demo invoices, which are worth about 10 USDC each. */
export const GIFT = 25_0000000n;
export const GIFTS_PER_DAY = 200;

const digits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join('');

/** The two check digits of a Brazilian company number. */
function cnpjDigits(base: string): string {
  const next = (s: string) => {
    const sum = [...s].reverse().reduce((n, d, i) => n + Number(d) * (2 + (i % 8)), 0);
    return sum % 11 < 2 ? 0 : 11 - (sum % 11);
  };
  const a = next(base);
  return `${a}${next(`${base}${a}`)}`;
}

/** A made-up company number that fails the official check, so nobody has it. */
export function testCnpj(): string {
  const base = `${digits(8)}0001`;
  const [a, b] = cnpjDigits(base);
  return `${base}${a}${(Number(b) + 1) % 10}`;
}

/** True only for identifiers that no tax office can have issued. */
export function isMadeUp(jurisdiction: number, id: string): boolean {
  if (jurisdiction === Jurisdiction.India) return /^00[A-Z0-9]{13}$/.test(id);
  if (jurisdiction === Jurisdiction.Brazil) return /^\d{14}$/.test(id) && cnpjDigits(id.slice(0, 12)) !== id.slice(12);
  return false;
}

export function demoInvoice(country: 'IN' | 'BR', total: number, invoiceKey: string, sellerGstin = testGstin()) {
  if (country === 'IN') {
    const buyer = testGstin();
    const qr = testQr({
      sellerGstin, buyerGstin: buyer, number: `DEMO-${digits(6)}`, total,
      issued: new Date(Date.now() - 3 * 86_400_000),
    }, invoiceKey);
    return { country, document: qr, identifier: sellerGstin, buyer };
  }
  const issued = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const identifier = testCnpj();
  const body = `35${issued.slice(2, 4)}${issued.slice(5, 7)}${identifier}55001${String(randomInt(1, 1e9)).padStart(9, '0')}1${digits(8)}`;
  const document = body + checkDigit(body);
  parseChave(document);
  return { country, document, identifier };
}

/** Adds the binder's signature to a visitor's `bind` call and sends it. */
export async function demoBind(ctx: Context, call: Submission, identifier: string): Promise<RelayResult> {
  const { deployment, demo, chain } = ctx;
  const bind = readCall(call.func);
  if (!demo || bind?.contract !== deployment.registry || bind.fn !== 'bind') {
    return { success: false, error: 'This is not a link request.' };
  }
  const [, jurisdiction, id] = bind.args.map((a) => scValToNative(a) as unknown);
  if (!isMadeUp(Number(jurisdiction), identifier)) {
    return { success: false, error: 'The demo only links made-up identifiers, to protect real companies.' };
  }
  if (toHex(identifierHash(fromHex(deployment.id_salt), identifier)) !== toHex(new Uint8Array(id as Uint8Array))) {
    return { success: false, error: 'The identifier does not match the request.' };
  }
  const binder = demo.binder.publicKey();
  const auth = await Promise.all(call.auth.map(async (entry) => {
    if (signerOf(entry) !== binder) return entry;
    const { function: approved, subInvocations } = entry.rootInvocation;
    const exact = approved.type === 'sorobanAuthorizedFunctionTypeContractFn' && subInvocations.length === 0
      && approved.contractFn.toXdr('base64') === (call.func as { invokeContract: { toXdr(f: 'base64'): string } }).invokeContract.toXdr('base64');
    if (!exact) throw new TypeError('The binder was asked to approve something else.');
    return chain.sign(entry, demo.binder);
  }));
  return ctx.relay({ func: call.func, auth });
}

/** Seconds until an invoice offered with `soon` falls due: long enough to finance and insure it, short enough to see a cover claim. */
export const SOON = 180;

/** Has the demo seller register an invoice and offer it to anyone. With `soon`, it falls due in minutes instead of 60 days. */
export async function demoOffer(ctx: Context, soon = false): Promise<RelayResult & { key?: string; seller?: string; document?: string; due?: number }> {
  const { demo, chain, deployment, relay } = ctx;
  const gstin = deployment.showcase?.seller_gstin;
  if (!demo || !gstin) return { success: false, error: 'The demo seller is not available.' };
  const seller = address(demo.seller.publicKey());
  // The cover pool risks a set share of its money on one seller, and every visitor's claim is on this one. Small amounts leave room for many.
  const total = soon ? randomInt(25_000, 35_000) : randomInt(40_000, 150_000);
  const { document } = demoInvoice('IN', total / 100, demo.invoiceKey, gstin);
  const now = Math.floor(Date.now() / 1000);
  const days = (n: number) => nativeToScVal(BigInt(now + n * 86_400), { type: 'u64' });
  const due = soon ? now + SOON : now + 60 * 86_400;
  const evidence = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('IndiaQr'), xdr.ScVal.scvBytes(Buffer.from(document))]);
  const registered = await relay(await chain.signed(invoke(deployment.registry, 'register', seller, evidence, nativeToScVal(BigInt(due), { type: 'u64' })), demo.seller));
  if (!registered.success) return registered;
  // The relay may answer before the ledger closes.
  await chain.server.pollTransaction(registered.hash, { attempts: 20 });
  const key = parseIndiaQr(document).key;
  const ask = xdr.ScVal.scvMap([
    ['expires', days(30)], ['financier', xdr.ScVal.scvVoid()], ['min_advance', i128(1n)], ['token', address(deployment.tokens.USDC)],
  ].map(([name, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name as string), val: val as xdr.ScVal })));
  const offered = await relay(await chain.signed(
    invoke(deployment.registry, 'ask', seller, xdr.ScVal.scvBytes(Buffer.from(key)), ask), demo.seller));
  return { ...offered, key: toHex(key), seller: demo.seller.publicKey(), document, due };
}

/** Gives an account test money, once. */
export async function demoFund(ctx: Context, account: string): Promise<RelayResult> {
  const { db, demo, chain, deployment } = ctx;
  if (!demo) return { success: false, error: 'The demo treasury is not available.' };
  const at = new Date().toISOString();
  if (await first(db, 'SELECT 1 FROM faucet WHERE account = ?', account)) {
    return { success: false, error: 'This account already received test money.' };
  }
  const { n } = (await first<{ n: number }>(db, 'SELECT count(*) AS n FROM faucet WHERE at > ?', `${at.slice(0, 10)}`))!;
  if (n >= GIFTS_PER_DAY) return { success: false, error: 'The demo treasury is empty for today.' };
  // Written first, so that two requests at once cannot both be paid.
  const noted = await db.batch([["INSERT INTO faucet VALUES (?, ?, '')", account, at]]).then(() => true, (e) => (console.error(e), false));
  let result: RelayResult;
  try {
    // Without a note of earlier gifts, only an empty account may have one.
    if (!noted && await chain.read<bigint>(invoke(deployment.tokens.USDC, 'balance', address(account))) > 0n) {
      return { success: false, error: 'This account already has test money.' };
    }
    const transfer = invoke(deployment.tokens.USDC, 'transfer', address(demo.treasury.publicKey()), address(account), i128(GIFT));
    result = await ctx.relay(await chain.signed(transfer, demo.treasury));
  } catch (e) {
    result = { success: false, error: e instanceof Error ? e.message.split('\n')[0]! : String(e) };
  }
  if (noted) await db.batch([result.success
    ? ['UPDATE faucet SET tx = ? WHERE account = ?', result.hash, account]
    : ['DELETE FROM faucet WHERE account = ?', account]]).catch((e) => console.error(e));
  return result;
}
