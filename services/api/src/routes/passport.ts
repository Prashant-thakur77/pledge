// The payment records that the passport contract keeps of buyers and sellers.
import { StrKey, xdr } from '@stellar/stellar-sdk';
import { accountRef, toHex } from '@pledge/sdk';
import type { Hono } from 'hono';
import { NoAnswer, address, invoke } from '../chain.ts';
import { first } from '../db.ts';
import { KEY, NO_KEY, keyIn, plain } from '../http.ts';
import type { Service } from '../service.ts';

const NO_PASSPORT = { error: 'This network has no passport contract.' };
const bytes = (hex: string) => xdr.ScVal.scvBytes(Buffer.from(hex, 'hex'));
const subject = (kind: 'Buyer' | 'Seller', value: xdr.ScVal) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(kind), value]);

export function passport(app: Hono, { make, limited, fresh, rowOf, notYet }: Service) {
  /** How far the service has kept the passport up to date: invoices it follows, and its latest readings. */
  app.get('/api/passport', limited('read'), async (c) => {
    const { db, deployment } = make(c);
    if (!deployment.passport) return c.json(NO_PASSPORT, 404);
    const totals = await first<{ watched: number; read: number }>(
      db,
      'SELECT count(*) AS watched, coalesce(sum(status <> -1), 0) AS read FROM watch',
    );
    const latest = await db.all('SELECT key, at, tx FROM watch WHERE tx IS NOT NULL ORDER BY at DESC LIMIT 3');
    return c.json({ passport: deployment.passport, ...totals, latest });
  });

  /**
   * The payment record of one party. An account gets its record as a seller, and as a buyer both for invoices it
   * confirmed itself and for the tax numbers bound to it. A 64-character reference is a buyer's hashed tax number.
   */
  app.get('/api/passport/of/:id', limited('read'), async (c) => {
    const { db, chain, deployment } = make(c);
    if (!deployment.passport) return c.json(NO_PASSPORT, 404);
    const contract = deployment.passport;
    const id = c.req.param('id') ?? '';
    const history = (s: xdr.ScVal) => chain.read<unknown>(invoke(contract, 'history', s)).then(plain);
    const asBuyer = (ref: string) => history(subject('Buyer', bytes(ref)));
    if (KEY.test(id.toLowerCase())) {
      const ref = id.toLowerCase();
      return c.json({ seller: null, buyer: [{ ref, via: 'reference', history: await asBuyer(ref) }] });
    }
    if (!StrKey.isValidEd25519PublicKey(id) && !StrKey.isValidContract(id)) {
      return c.json({ error: 'Give an account, a contract or a 64-character reference.' }, 400);
    }
    const bound = await db.all<{ id: string }>('SELECT id FROM bindings WHERE account = ? LIMIT 5', id);
    const refs = [
      { ref: toHex(accountRef(id)), via: 'account' },
      ...bound.map((b) => ({ ref: b.id, via: 'tax number' })),
    ];
    const [seller, ...buyers] = await Promise.all([
      history(subject('Seller', address(id))),
      ...refs.map((r) => asBuyer(r.ref)),
    ]);
    return c.json({ seller, buyer: refs.map((r, i) => ({ ...r, history: buyers[i] })) });
  });

  /** What the passport has learned about the buyer and the seller, and what cover on the invoice costs. Read from the ledger. */
  app.get('/api/records/:key/standing', limited('read'), async (c) => {
    const key = keyIn(c);
    if (!key) return c.json(NO_KEY, 400);
    if (!make(c).deployment.passport) return c.json(NO_PASSPORT, 404);
    const ctx = await fresh(c);
    const { db, chain, deployment } = ctx;
    const { passport: contract, cover } = deployment;
    const record = await rowOf(ctx, key);
    // The index learns of the buyer a moment after it learns of the invoice.
    if (!record?.buyer_ref) return notYet(c, ctx, key);
    const read = (from: string | undefined, fn: string, ...args: xdr.ScVal[]) =>
      from
        ? chain.read<unknown>(invoke(from, fn, ...args)).catch((e: Error) => {
            if (e instanceof NoAnswer) throw e;
            return null;
          })
        : Promise.resolve(null);
    // The number of the pool's error says why it sells no cover.
    const price = async () => {
      if (!cover) return { quote: null, refused: null };
      try {
        return { quote: await chain.read<unknown>(invoke(cover, 'quote', bytes(key))), refused: null };
      } catch (e) {
        if (e instanceof NoAnswer) throw e;
        const code = /Error\(Contract, #(\d+)\)/.exec((e as Error).message)?.[1];
        return { quote: null, refused: code ? Number(code) : null };
      }
    };
    const [buyer_named, buyer, seller, seen, held, { quote, refused }] = await Promise.all([
      read(contract, 'names_buyer', bytes(record.buyer_ref)),
      read(contract, 'history', subject('Buyer', bytes(record.buyer_ref))),
      read(contract, 'history', subject('Seller', address(record.seller))),
      read(contract, 'seen', bytes(key)),
      read(cover, 'cover', bytes(key)),
      price(),
    ]);
    const kept = await first(db, 'SELECT status, late, at, tx FROM watch WHERE key = ?', key);
    return c.json(
      plain({
        passport: contract,
        cover: cover ?? null,
        buyer_named,
        buyer,
        seller,
        seen,
        held,
        quote,
        refused,
        kept: kept ?? null,
      }) as object,
    );
  });
}
