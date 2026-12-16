// MOCK helpers for the public demo. They replace two things a visitor cannot
// have: a tax identifier proven to be theirs, and an invoice signed by a
// government. Both refuse identifiers that could belong to a real company.
import { randomInt } from 'node:crypto';
import { Jurisdiction, checkDigit, fromHex, identifierHash, parseChave, toHex } from '@pledge/sdk';
import { scValToNative } from '@stellar/stellar-sdk';
import { testGstin, testQr } from '../../../scripts/lib/invoices.ts';
import { address, i128, invoke, readCall, signerOf, type Submission } from './chain.ts';
import type { Context } from './context.ts';
import { first } from './db.ts';
import type { RelayResult } from './relay.ts';

/** Enough for several demo invoices, which are worth about 10 USDC each. */
const GIFT = 25_0000000n;
const GIFTS_PER_DAY = 100;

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

export function demoInvoice(country: 'IN' | 'BR', total: number, invoiceKey: string) {
  if (country === 'IN') {
    const sellerGstin = testGstin();
    const qr = testQr({
      sellerGstin, buyerGstin: testGstin(), number: `DEMO-${digits(6)}`, total,
      issued: new Date(Date.now() - 3 * 86_400_000),
    }, invoiceKey);
    return { country, document: qr, identifier: sellerGstin };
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
  await db.batch([["INSERT INTO faucet VALUES (?, ?, '')", account, at]]);
  let result: RelayResult;
  try {
    const transfer = invoke(deployment.tokens.USDC, 'transfer', address(demo.treasury.publicKey()), address(account), i128(GIFT));
    result = await ctx.relay(await chain.signed(transfer, demo.treasury));
  } catch (e) {
    result = { success: false, error: e instanceof Error ? e.message.split('\n')[0]! : String(e) };
  }
  await db.batch([result.success
    ? ['UPDATE faucet SET tx = ? WHERE account = ?', result.hash, account]
    : ['DELETE FROM faucet WHERE account = ?', account]]);
  return result;
}
