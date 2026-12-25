// MOCK helpers for the public demo. They replace two things a visitor cannot
// have: a tax identifier proven to be theirs, and an invoice signed by a
// government. Both refuse identifiers that could belong to a real company.
import { createHash, randomInt } from 'node:crypto';
import {
  Jurisdiction,
  checkDigit,
  fromHex,
  identifierHash,
  parseChave,
  parseIndiaQr,
  toHex,
  tokenMeaning,
} from '@pledge/sdk';
import { nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { testGstin, testQr } from '../../../scripts/lib/invoices.ts';
import { address, codeOf, i128, invoke, readCall, signerOf, type Submission } from './chain.ts';
import type { Context } from './context.ts';
import { type Db, type Statement, first } from './db.ts';
import { type RelayResult, onItsWay } from './relay.ts';

/** Enough for several demo invoices, which are worth about 10 USDC each. */
export const GIFT = 25_0000000n;
export const GIFTS_PER_DAY = 200;
/** One person trying the whole story takes two gifts, and an office shares one address. */
export const GIFTS_PER_VISITOR = 40;
/** Demo offers. The cover pool's demo and the desks ask for one at a time. */
export const OFFERS_PER_VISITOR = 40;
export const OFFERS_PER_DAY = 400;
/** Requests to buyers from one network address in a day. A buyer's list shows the newest two hundred. */
export const REQUESTS_PER_VISITOR = 30;
/** While the database cannot note a gift, the treasury gives only what it holds above this. */
export const KEEP_BACK = 10_000_0000000n;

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

/** `twin` is a second genuine invoice for the same sale, which only a person can tell from two sales. */
export function demoInvoice(country: 'IN' | 'BR', total: number, invoiceKey: string, sellerGstin = testGstin()) {
  if (country === 'IN') {
    const buyer = testGstin();
    const [document, twin] = [0, 1].map(() =>
      testQr(
        {
          sellerGstin,
          buyerGstin: buyer,
          number: `DEMO-${digits(6)}`,
          total,
          issued: new Date(Date.now() - 3 * 86_400_000),
        },
        invoiceKey,
      ),
    ) as [string, string];
    return { country, document, twin, identifier: sellerGstin, buyer };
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
  // A number here would become the length of an array, and could take all the memory there is.
  const hash = bind.args[2];
  if (hash?.type !== 'scvBytes' || hash.bytes.value.length !== 32)
    return { success: false, error: 'This is not a link request.' };
  const jurisdiction = scValToNative(bind.args[1]!) as unknown;
  if (!isMadeUp(Number(jurisdiction), identifier)) {
    return { success: false, error: 'The demo only links made-up identifiers, to protect real companies.' };
  }
  if (toHex(identifierHash(fromHex(deployment.id_salt), identifier)) !== toHex(hash.bytes.value)) {
    return { success: false, error: 'The identifier does not match the request.' };
  }
  const binder = demo.binder.publicKey();
  const auth = await Promise.all(
    call.auth.map(async (entry) => {
      if (signerOf(entry) !== binder) return entry;
      const { function: approved, subInvocations } = entry.rootInvocation;
      const exact =
        approved.type === 'sorobanAuthorizedFunctionTypeContractFn' &&
        subInvocations.length === 0 &&
        approved.contractFn.toXdr('base64') ===
          (call.func as { invokeContract: { toXdr(f: 'base64'): string } }).invokeContract.toXdr('base64');
      if (!exact) throw new TypeError('The binder was asked to approve something else.');
      return chain.sign(entry, demo.binder);
    }),
  );
  return onItsWay(await ctx.relay({ func: call.func, auth }));
}

/** Seconds until an invoice offered with `soon` falls due: long enough to finance and insure it, short enough to see a cover claim. */
export const SOON = 180;

/** Has the demo seller register an invoice and offer it to anyone, or to `only` one account. With `soon`, it falls due in minutes instead of 60 days. */
export async function demoOffer(
  ctx: Context,
  { soon = false, only }: { soon?: boolean; only?: string } = {},
): Promise<RelayResult & { key?: string; seller?: string; document?: string; due?: number }> {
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
  const registered = onItsWay(
    await relay(
      await chain.signed(
        invoke(deployment.registry, 'register', seller, evidence, nativeToScVal(BigInt(due), { type: 'u64' })),
        demo.seller,
      ),
    ),
  );
  if (!registered.success) return registered;
  // The relay may answer before the ledger closes.
  await chain.server.pollTransaction(registered.hash, { attempts: 20 });
  const key = parseIndiaQr(document).key;
  const ask = xdr.ScVal.scvMap(
    [
      ['expires', days(30)],
      ['financier', only ? address(only) : xdr.ScVal.scvVoid()],
      ['min_advance', i128(1n)],
      ['token', address(deployment.tokens.USDC)],
    ].map(([name, val]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name as string), val: val as xdr.ScVal })),
  );
  const offered = onItsWay(
    await relay(
      await chain.signed(
        invoke(deployment.registry, 'ask', seller, xdr.ScVal.scvBytes(Buffer.from(key)), ask),
        demo.seller,
      ),
    ),
  );
  return { ...offered, key: toHex(key), seller: demo.seller.publicKey(), document, due };
}

/** What a visitor is called in the day's counts: not by address, and by another name each day. */
const nameToday = (visitor: string, day: string) => createHash('sha256').update(`${day} ${visitor}`).digest('hex');

/** Counts one more of `what` today, unless that would be more than `most`. It is one statement, so requests at the same moment cannot share the last one. */
const countOne = async (db: Db, what: string, day: string, most: number): Promise<boolean> =>
  (await first(
    db,
    'INSERT INTO gifts VALUES (?, ?, 1) ON CONFLICT (visitor, day) DO UPDATE SET n = n + 1 WHERE n < ? RETURNING n',
    what,
    day,
    most,
  )) !== undefined;

/** Notes a gift before it is paid, so that two requests at once cannot both be. Says why not, or answers how to take the note back. */
async function noteGift(
  db: Db,
  account: string,
  visitor: string,
): Promise<{ refused: string } | { undo: () => Promise<void>; paid: (tx: string) => Promise<void> }> {
  const at = new Date().toISOString();
  const day = at.slice(0, 10);
  const who = nameToday(visitor, day);
  const noted = await first(
    db,
    `INSERT INTO faucet SELECT ?, ?, '' WHERE (SELECT count(*) FROM faucet WHERE at > ?) < ?
    ON CONFLICT DO NOTHING RETURNING account`,
    account,
    at,
    day,
    GIFTS_PER_DAY,
  );
  if (!noted) {
    return {
      refused: (await first(db, 'SELECT 1 FROM faucet WHERE account = ?', account))
        ? 'Each account gets test money once. Use another account to go on.'
        : 'The demo treasury is empty for today.',
    };
  }
  const forget: Statement = ['DELETE FROM faucet WHERE account = ?', account];
  if (!(await countOne(db, who, day, GIFTS_PER_VISITOR))) {
    await db.batch([forget]);
    return { refused: 'Your network address has had its share of test money for today. Try again tomorrow.' };
  }
  return {
    undo: () => db.batch([forget, ['UPDATE gifts SET n = n - 1 WHERE visitor = ? AND day = ?', who, day]]),
    paid: (tx) =>
      db.batch([
        ['UPDATE faucet SET tx = ? WHERE account = ?', tx, account],
        ['DELETE FROM gifts WHERE day <> ?', day],
      ]),
  };
}

/** Why this visitor gets no more demo offers today, or nothing. Each offer costs the service two transactions. */
export async function offersOver(db: Db, visitor: string): Promise<string | undefined> {
  const day = new Date().toISOString().slice(0, 10);
  try {
    if (!(await countOne(db, nameToday(`offers ${visitor}`, day), day, OFFERS_PER_VISITOR)))
      return 'Your network address has had its share of demo offers for today. Register an invoice at the seller desk instead.';
    if (!(await countOne(db, 'offers', day, OFFERS_PER_DAY)))
      return 'The demo seller has made enough offers for today. Register an invoice at the seller desk instead.';
  } catch (e) {
    console.error(e); // Without the database, the limit for each minute still holds.
  }
  return undefined;
}

/** Whether this visitor has asked buyers for enough today. Nobody signs a request, so it must not be cheap to fill a buyer's list. */
export const requestsOver = async (db: Db, visitor: string): Promise<boolean> => {
  const day = new Date().toISOString().slice(0, 10);
  return !(await countOne(db, nameToday(`requests ${visitor}`, day), day, REQUESTS_PER_VISITOR));
};

/** Gives an account test money, once. */
export async function demoFund(ctx: Context, account: string, visitor = 'local'): Promise<RelayResult> {
  const { db, demo, chain, deployment } = ctx;
  if (!demo) return { success: false, error: 'The demo treasury is not available.' };
  const {
    tokens: { USDC },
    smart_account,
  } = deployment;
  // Anyone can make up the address of a contract. Only a passkey account that was really made gets money.
  if (account.startsWith('C') && smart_account && !(await runs(ctx, account, smart_account.wasm_hash))) {
    return { success: false, error: 'There is no passkey account at this address.' };
  }
  const note = await noteGift(db, account, visitor).catch((e) => (console.error(e), undefined));
  if (note && 'refused' in note) return { success: false, error: note.refused };
  let result: RelayResult;
  try {
    const holds = (who: string) => chain.read<bigint>(invoke(USDC, 'balance', address(who)));
    // Without a note of earlier gifts, only an empty account may have one, and the treasury keeps a reserve.
    if (!note && (await holds(account)) > 0n) return { success: false, error: 'This account already has test money.' };
    if (!note && (await holds(demo.treasury.publicKey())) - GIFT < KEEP_BACK)
      return { success: false, error: 'The demo treasury is empty for today.' };
    result = onItsWay(
      await ctx.relay(
        await chain.signed(
          invoke(USDC, 'transfer', address(demo.treasury.publicKey()), address(account), i128(GIFT)),
          demo.treasury,
        ),
      ),
    );
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    // The token numbers its errors itself. A page would read a bare number as one of the register's.
    const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
    result = { success: false, error: (code && tokenMeaning(Number(code))) || text.split('\n')[0]! };
  }
  // The first relayer sent the money and could not say so. It must not be sent twice, and there is no transaction to name.
  if (!result.success && result.earlier) return { success: true, hash: '', status: 'sent earlier' };
  if (note) await (result.success ? note.paid(result.hash) : note.undo()).catch((e) => console.error(e));
  return result;
}

/** Whether a contract runs this code. A new account can take a few seconds to show on every server. */
async function runs({ chain }: Context, contract: string, code: string): Promise<boolean> {
  for (let tries = 0; tries < 5; tries++) {
    if (tries) await new Promise((done) => setTimeout(done, 1_500));
    const found = await codeOf(chain, contract);
    if (found !== null) return found === code;
  }
  return false;
}
