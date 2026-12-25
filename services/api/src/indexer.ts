import { Status } from '@pledge/sdk';
import { type Db, type Statement, first } from './db.ts';
import { type Event, type RecordRow, fold, readEvent } from './fold.ts';
import type { Rpc } from './rpc.ts';

const PAGE = 100;

// One JSON parameter carries a whole page, so the number of queries does not
// grow with the number of events.
const each = (columns: string[]) => columns.map((c) => `value ->> '${c}'`).join(', ');
const RECORD = [
  'key',
  'seller',
  'level',
  'jurisdiction',
  'face',
  'currency',
  'test_key',
  'status',
  'offered',
  'owner',
  'token',
  'advance',
  'owed',
  'paid',
  'external',
  'registered_at',
  'last_event',
];

export interface Progress {
  events: number;
  latestLedger: number;
  /** The whole history up to `latestLedger` was read. */
  complete: boolean;
}

/** Marks the invoices of our load tests, which the public lists leave out. New ones are marked as they are stored. */
export async function markLoadTests(db: Db, sellers: readonly string[] = []): Promise<void> {
  const list = JSON.stringify(sellers);
  if ((await first<{ v: string }>(db, "SELECT v FROM meta WHERE k = 'load_tests'"))?.v === list) return;
  const isLoad = 'seller IN (SELECT value FROM json_each(?))';
  await db.batch([
    [`UPDATE records SET load = ${isLoad} WHERE load <> (${isLoad})`, list, list],
    ["UPDATE meta SET v = v || '+' WHERE k = 'changed'"],
    ["INSERT INTO meta VALUES ('load_tests', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", list],
  ]);
}

/** Ledgers whose events the RPC had dropped before this service read them. */
export interface Gap {
  after: number;
  before: number;
  found_at: string;
}

const STILL_OPEN = [Status.Registered, Status.Pledged, Status.PartiallyPaid, Status.Disputed];

/** The next page of events. */
async function next(db: Db, rpc: Rpc, contract: string, startLedger: number, cursor: string | undefined) {
  if (cursor) {
    try {
      return await rpc.events(contract, { cursor }, PAGE);
    } catch (e) {
      // The RPC keeps about a week of events, and takes no cursor from before that. A service that slept longer would
      // never read again, so it goes on from the oldest event there is, and says which ones it missed.
      const { oldestLedger } = await rpc.health().catch(() => {
        throw e;
      });
      const after = ledgerOf(cursor);
      if (after >= oldestLedger) throw e;
      const gap: Gap = { after, before: oldestLedger + 1, found_at: new Date().toISOString() };
      console.error(`The events between ledgers ${gap.after} and ${gap.before} are gone from the RPC.`);
      await db.batch([
        ["INSERT INTO meta VALUES ('gap', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", JSON.stringify(gap)],
        [`UPDATE records SET buyer_ref = NULL WHERE status IN (${STILL_OPEN})`],
      ]);
    }
  }
  // It refuses to start before the oldest ledger it has.
  const { oldestLedger } = await rpc.health();
  return rpc.events(contract, { startLedger: Math.max(startLedger, oldestLedger + 1) }, PAGE);
}

/** Copies new contract events into the database. */
export async function sync(db: Db, rpc: Rpc, contract: string, startLedger: number, maxPages = 5): Promise<Progress> {
  let cursor = (await first<{ v: string }>(db, "SELECT v FROM meta WHERE k = 'cursor'"))?.v;
  let count = 0;
  for (let page = 1; ; page++) {
    const batch = await next(db, rpc, contract, startLedger, cursor);
    const events = batch.events.map(readEvent).filter((e) => e !== undefined);
    await store(db, rpc, contract, events, batch);
    count += events.length;
    // A page also ends when the RPC has scanned enough ledgers, so only an
    // unchanged cursor or the newest ledger means that nothing is left.
    const complete =
      batch.events.length < PAGE && (batch.cursor === cursor || ledgerOf(batch.cursor) >= batch.latestLedger);
    cursor = batch.cursor;
    if (complete || page === maxPages) return { events: count, latestLedger: batch.latestLedger, complete };
  }
}

/** Newer events than the database holds, and the invoices as they stand after them. */
export interface Late {
  events: Event[];
  records: Map<string, DetailedRow>;
}
export type DetailedRow = RecordRow & { buyer_ref: string | null; issued: number | null; due: number | null };

/** Reads past the end of the database without writing, for when it takes no writes. */
export async function readLate(db: Db, rpc: Rpc, contract: string, maxPages = 3): Promise<Late> {
  let cursor = (await first<{ v: string }>(db, "SELECT v FROM meta WHERE k = 'cursor'"))?.v;
  const events: Event[] = [];
  for (let page = 1; cursor && page <= maxPages; page++) {
    const batch = await rpc.events(contract, { cursor }, PAGE);
    events.push(...batch.events.map(readEvent).filter((e) => e !== undefined));
    if (batch.cursor === cursor || ledgerOf(batch.cursor) >= batch.latestLedger) break;
    cursor = batch.cursor;
  }
  const rows = await refold(db, events);
  const found = await rpc.records(
    contract,
    rows.slice(-100).map((r) => r.key),
  );
  return {
    events,
    records: new Map(
      rows.map((r) => {
        const d = found.get(r.key);
        return [
          r.key,
          {
            ...r,
            buyer_ref: (d?.buyer_ref as string) ?? null,
            issued: d ? Number(d.issued) : null,
            due: d ? dueOf(d.due) : null,
          },
        ];
      }),
    ),
  };
}

/** The invoices that `events` touch, rebuilt from their whole history. */
async function refold(db: Db, events: Event[]): Promise<RecordRow[]> {
  const keys = [...new Set(events.flatMap((e) => (e.key ? [e.key] : [])))];
  if (keys.length === 0) return [];
  const known = await db.all<Omit<Event, 'data'> & { data: string }>(
    'SELECT * FROM events WHERE key IN (SELECT value FROM json_each(?))',
    JSON.stringify(keys),
  );
  const all = new Map(known.map((e) => [e.id, { ...e, data: JSON.parse(e.data) } as Event]));
  events.forEach((e) => all.set(e.id, e));
  const ordered = [...all.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  return keys.map((key) => fold(ordered.filter((e) => e.key === key))).filter((r) => r !== undefined);
}

/** A cursor starts with ledger, transaction and operation packed into 64 bits. */
const ledgerOf = (cursor: string) => Number(BigInt(cursor.split('-')[0]!) >> 32n);

async function store(
  db: Db,
  rpc: Rpc,
  contract: string,
  events: Event[],
  { cursor, latestLedger }: { cursor: string; latestLedger: number },
) {
  const gap = await first(db, "SELECT v FROM meta WHERE k = 'gap'");
  const statements: Statement[] = [];
  if (events.length > 0) {
    // Tells the service that answers built from the invoice table are out of date.
    statements.push([
      "INSERT INTO meta VALUES ('changed', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v WHERE excluded.v > meta.v",
      events.at(-1)!.id,
    ]);
    statements.push([
      `INSERT OR IGNORE INTO events SELECT ${each(['id', 'type', 'key', 'tx', 'ledger', 'at', 'data'])} FROM json_each(?)`,
      JSON.stringify(events.map((e) => ({ ...e, data: JSON.stringify(e.data) }))),
    ]);
    const bound = new Map(events.filter((e) => e.type === 'bound').map((e) => [e.data.id, e]));
    if (bound.size > 0) {
      statements.push([
        `INSERT INTO bindings SELECT ${each(['id', 'account', 'last_event'])} FROM json_each(?) WHERE true
         ON CONFLICT (id) DO UPDATE SET account = excluded.account, last_event = excluded.last_event
         WHERE excluded.last_event >= bindings.last_event`,
        JSON.stringify(
          [...bound.values()].map((e) => ({ id: e.data.id, account: e.data.account ?? null, last_event: e.id })),
        ),
      ]);
    }
    const rows = await refold(db, events);
    if (rows.length > 0) {
      statements.push([
        `INSERT INTO records (${RECORD}, load) SELECT ${each(RECORD)},
           value ->> 'seller' IN (SELECT t.value FROM meta, json_each(meta.v) AS t WHERE k = 'load_tests') FROM json_each(?) WHERE true
         ON CONFLICT (key) DO UPDATE SET ${RECORD.slice(7).map((c) => `${c} = excluded.${c}`)}
         WHERE excluded.last_event >= records.last_event`,
        JSON.stringify(rows),
      ]);
      // A history with a gap does not say how an invoice stands. The ledger does.
      if (gap)
        statements.push([
          'UPDATE records SET buyer_ref = NULL WHERE key IN (SELECT value FROM json_each(?))',
          JSON.stringify(rows.map((r) => r.key)),
        ]);
    }
  }
  statements.push(
    ["INSERT INTO meta VALUES ('cursor', ?) ON CONFLICT (k) DO UPDATE SET v = MAX(v, excluded.v)", cursor],
    ["INSERT INTO meta VALUES ('synced_at', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", String(Date.now())],
  );
  await db.batch(statements);
  await addDetails(db, rpc, contract, gap ? latestLedger : undefined);
}

/** The latest time that JavaScript can write as a date. The contract takes any due date up to 2^64 seconds. */
const LAST_DATE = 8_640_000_000_000;
const dueOf = (due: unknown) => Math.min(Number(due), LAST_DATE);

/**
 * Adds what the events leave out: the buyer and the dates. Also for older invoices, when the network did not give them
 * before. After a gap in the events it takes the state of the invoice too, as it stands in ledger `since` or later.
 */
async function addDetails(db: Db, rpc: Rpc, contract: string, since?: number) {
  const missing = await db.all<{ key: string }>('SELECT key FROM records WHERE buyer_ref IS NULL LIMIT 100');
  const records = await rpc.records(
    contract,
    missing.map((r) => r.key),
    since,
  );
  if (records.size === 0) return;
  const state = ['status', 'owner', 'token', 'advance', 'owed', 'paid'].map((c) => `${c} = d.value ->> '${c}', `);
  const offered = `offered = CASE d.value ->> 'status' WHEN ${Status.Registered} THEN offered ELSE 0 END, `;
  await db.batch([
    ["UPDATE meta SET v = v || '+' WHERE k = 'changed'"],
    [
      `UPDATE records SET ${since === undefined ? '' : state.join('') + offered}
       buyer_ref = d.value ->> 'buyer_ref', issued = d.value ->> 'issued', due = d.value ->> 'due'
     FROM json_each(?) AS d WHERE records.key = d.value ->> 'key'`,
      JSON.stringify([...records.values()].map((r) => ({ ...r, issued: Number(r.issued), due: dueOf(r.due) }))),
    ],
  ]);
}
