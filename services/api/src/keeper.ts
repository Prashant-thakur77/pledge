// Keeps the passport contract's payment record up to date. The passport only
// learns what it is shown, so after each sync the service asks it to read the
// invoices whose state changed or whose due date passed. It refuses invoices
// without any proof, so those are left out. Anyone may make these calls; the
// service pays their fees from its testnet key.
import { xdr } from '@stellar/stellar-sdk';
import { invoke } from './chain.ts';
import { Level, Status } from '@pledge/sdk';
import { type Db, first } from './db.ts';
import type { Relay } from './relay.ts';

/** Financed, and not all of it paid. */
const OPEN: Status[] = [Status.Pledged, Status.PartiallyPaid];
/** Ledger time can trail the clock, so a due date counts as passed a little later. */
const MARGIN = 300;
/** Being paid by the date can only be seen while the date is still ahead, so an invoice this close to it goes first. */
const SOON = 86_400;
/** After this many failed readings an invoice is left alone until the next day. */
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
  const watched = (await startOver(db, passport, skip)) + (await watchNew(db, new Set(skip), page));
  await tryAgainTomorrow(db, new Date(now * 1000).toISOString().slice(0, 10));

  const due = await db.all<{ key: string; status: number; late: number; record: Status; due: number | null }>(
    `SELECT w.key, w.status, w.late, r.status AS record, r.due FROM watch w JOIN records r ON r.key = w.key
     WHERE w.tries < ? AND r.level > ${Level.Unverified} AND (w.status <> r.status OR (r.status IN (${OPEN.join()}) AND r.due < ? AND w.late = 0))
     ORDER BY w.status = -1, coalesce(r.due BETWEEN ? AND ?, 0) DESC, CASE WHEN r.due BETWEEN ? AND ? THEN r.due END, r.registered_at DESC, w.key LIMIT ?`,
    MAX_TRIES,
    now - MARGIN,
    now,
    now + SOON,
    now,
    now + SOON,
    limit,
  );
  const kept: Kept = { watched, observed: [], failed: [] };
  let refused = false;
  for (const row of due) {
    const result = await relay(observeCall(passport, row.key));
    if (result.success) {
      const late = row.late || (OPEN.includes(row.record) && row.due !== null && row.due < now - MARGIN) ? 1 : 0;
      await db.batch([
        [
          'UPDATE watch SET status = ?, late = ?, tries = 0, at = ?, tx = ? WHERE key = ?',
          row.record,
          late,
          new Date(now * 1000).toISOString(),
          result.hash,
          row.key,
        ],
      ]);
      kept.observed.push({ key: row.key, tx: result.hash });
    } else {
      refused ||= result.why === 'refused' || result.why === 'earlier';
      kept.failed.push({ key: row.key, error: result.error });
    }
  }
  // When nothing got through and no contract said no, the network or the relay is down. That is not the invoice's fault.
  if (kept.failed.length && (refused || kept.observed.length)) {
    await db.batch([
      [
        'UPDATE watch SET tries = tries + 1 WHERE key IN (SELECT value FROM json_each(?))',
        JSON.stringify(kept.failed.map((f) => f.key)),
      ],
    ]);
  }
  return kept;
}

/** A new passport contract has read nothing yet, so every financed invoice is queued for it at once. */
async function startOver(db: Db, passport: string, skip: readonly string[]): Promise<number> {
  if ((await first<{ v: string }>(db, "SELECT v FROM meta WHERE k = 'keeper_for'"))?.v === passport) return 0;
  await db.batch([
    ['DELETE FROM watch'],
    [
      'INSERT INTO watch (key, status) SELECT key, -1 FROM records WHERE owner IS NOT NULL AND seller NOT IN (SELECT value FROM json_each(?))',
      JSON.stringify(skip),
    ],
    [
      "INSERT INTO meta SELECT 'keeper', coalesce(max(id), '') FROM events WHERE true ON CONFLICT (k) DO UPDATE SET v = excluded.v",
    ],
    ["INSERT INTO meta VALUES ('keeper_for', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", passport],
  ]);
  return (await first<{ n: number }>(db, 'SELECT count(*) AS n FROM watch'))!.n;
}

/** Gives the invoices that were left alone a new chance, once a day. */
async function tryAgainTomorrow(db: Db, day: string) {
  if ((await first<{ v: string }>(db, "SELECT v FROM meta WHERE k = 'keeper_day'"))?.v === day) return;
  await db.batch([
    ['UPDATE watch SET tries = 0 WHERE tries > 0'],
    ["INSERT INTO meta VALUES ('keeper_day', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", day],
  ]);
}

/** Adds the financed invoices that appeared in events since the last run. */
async function watchNew(db: Db, skip: Set<string>, page: number): Promise<number> {
  const cursor = (await first<{ v: string }>(db, "SELECT v FROM meta WHERE k = 'keeper'"))?.v ?? '';
  const events = await db.all<{ id: string; key: string | null; seller: string | null; owner: string | null }>(
    `SELECT e.id, e.key, r.seller, r.owner FROM events e LEFT JOIN records r ON r.key = e.key
     WHERE e.id > ? ORDER BY e.id LIMIT ?`,
    cursor,
    page,
  );
  if (events.length === 0) return 0;
  const keys = new Set(events.filter((e) => e.key && e.owner && e.seller && !skip.has(e.seller)).map((e) => e.key!));
  await db.batch([
    // A new event means the invoice changed, so failed readings start counting again.
    [
      'INSERT INTO watch (key, status) SELECT value, -1 FROM json_each(?) WHERE true ON CONFLICT (key) DO UPDATE SET tries = 0',
      JSON.stringify([...keys]),
    ],
    ["INSERT INTO meta VALUES ('keeper', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", events.at(-1)!.id],
  ]);
  return keys.size;
}
