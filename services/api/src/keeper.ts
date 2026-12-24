// Keeps the passport contract's payment record up to date. The passport only
// learns what it is shown, so after each sync the service asks it to read the
// invoices whose state changed or whose due date passed. It refuses invoices
// without any proof, so those are left out. Anyone may make these calls; the
// service pays their fees from its testnet key.
import { xdr } from '@stellar/stellar-sdk';
import { invoke } from './chain.ts';
import { Level } from '@pledge/sdk';
import { type Db, first } from './db.ts';
import type { Relay } from './relay.ts';

const PLEDGED = 1;
const PARTIALLY_PAID = 2;
/** Ledger time can trail the clock, so a due date counts as passed a little later. */
const MARGIN = 300;
/** After this many failed readings an invoice is left alone. */
const MAX_TRIES = 5;

export interface KeepOptions {
  /** Sellers whose invoices are load tests. */
  skip?: readonly string[];
  /** Unix seconds. */
  now?: number;
  /** Readings sent in one run. Each one is a transaction. */
  limit?: number;
  /** Events looked at in one run. */
  page?: number;
}

export interface Kept {
  watched: number;
  observed: { key: string; tx: string }[];
  failed: { key: string; error: string }[];
}

export const observeCall = (passport: string, key: string) => ({
  func: invoke(passport, 'observe', xdr.ScVal.scvBytes(Buffer.from(key, 'hex'))),
  auth: [],
});

export async function keep(db: Db, relay: Relay, passport: string, options: KeepOptions = {}): Promise<Kept> {
  const { skip = [], now = Math.floor(Date.now() / 1000), limit = 2, page = 1000 } = options;
  await startOver(db, passport);
  const watched = await watchNew(db, new Set(skip), page);

  const due = await db.all<{ key: string; status: number; late: number; record: number; due: number | null }>(
    `SELECT w.key, w.status, w.late, r.status AS record, r.due FROM watch w JOIN records r ON r.key = w.key
     WHERE w.tries < ? AND r.level > ${Level.Unverified} AND (w.status <> r.status OR (r.status IN (${PLEDGED}, ${PARTIALLY_PAID}) AND r.due < ? AND w.late = 0))
     ORDER BY w.status = -1, r.due, w.key LIMIT ?`,
    MAX_TRIES, now - MARGIN, limit,
  );
  const kept: Kept = { watched, observed: [], failed: [] };
  for (const row of due) {
    const result = await relay(observeCall(passport, row.key));
    if (result.success) {
      const late = row.late || ((row.record === PLEDGED || row.record === PARTIALLY_PAID) && row.due !== null && row.due < now - MARGIN) ? 1 : 0;
      await db.batch([[
        'UPDATE watch SET status = ?, late = ?, tries = 0, at = ?, tx = ? WHERE key = ?',
        row.record, late, new Date(now * 1000).toISOString(), result.hash, row.key,
      ]]);
      kept.observed.push({ key: row.key, tx: result.hash });
    } else {
      await db.batch([['UPDATE watch SET tries = tries + 1 WHERE key = ?', row.key]]);
      kept.failed.push({ key: row.key, error: result.error });
    }
  }
  return kept;
}

/** A new passport contract has read nothing yet, so what the last one was shown is forgotten. */
async function startOver(db: Db, passport: string) {
  if ((await first<{ v: string }>(db, "SELECT v FROM meta WHERE k = 'keeper_for'"))?.v === passport) return;
  await db.batch([
    ['DELETE FROM watch'],
    ["DELETE FROM meta WHERE k = 'keeper'"],
    ["INSERT INTO meta VALUES ('keeper_for', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", passport],
  ]);
}

/** Adds the financed invoices that appeared in events since the last run. */
async function watchNew(db: Db, skip: Set<string>, page: number): Promise<number> {
  const cursor = (await first<{ v: string }>(db, "SELECT v FROM meta WHERE k = 'keeper'"))?.v ?? '';
  const events = await db.all<{ id: string; key: string | null; seller: string | null; owner: string | null }>(
    `SELECT e.id, e.key, r.seller, r.owner FROM events e LEFT JOIN records r ON r.key = e.key
     WHERE e.id > ? ORDER BY e.id LIMIT ?`,
    cursor, page,
  );
  if (events.length === 0) return 0;
  const keys = new Set(events.filter((e) => e.key && e.owner && e.seller && !skip.has(e.seller)).map((e) => e.key!));
  await db.batch([
    // A new event means the invoice changed, so failed readings start counting again.
    ['INSERT INTO watch (key, status) SELECT value, -1 FROM json_each(?) WHERE true ON CONFLICT (key) DO UPDATE SET tries = 0', JSON.stringify([...keys])],
    ["INSERT INTO meta VALUES ('keeper', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", events.at(-1)!.id],
  ]);
  return keys.size;
}
