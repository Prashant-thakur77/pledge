import { beforeEach, describe, expect, it } from 'vitest';
import { scValToNative } from '@stellar/stellar-sdk';
import { readCall } from '../src/chain.ts';
import type { Db } from '../src/db.ts';
import { keep } from '../src/keeper.ts';
import type { Relay, RelayResult } from '../src/relay.ts';
import { openSqlite } from '../src/sqlite.ts';

const PASSPORT = 'CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W';
const NOW = 1_800_000_000;
const key = (n: number) => n.toString(16).padStart(64, '0');
let events = 0;

async function invoice(
  db: Db,
  n: number,
  fields: { seller?: string; owner?: string | null; status?: number; due?: number; level?: number; at?: string },
) {
  const { seller = 'SELLER', owner = 'FACTOR', status = 1, due = NOW + 86_400, level = 3, at = 'x' } = fields;
  await db.batch([
    [
      `INSERT INTO records (key, seller, level, jurisdiction, face, currency, test_key, status, offered, owner, token, advance, owed, paid,
      external, registered_at, last_event, due) VALUES (?, ?, ?, 0, '1000', 'INR', 1, ?, 0, ?, 'USDC', '800', '1000', '0', 0, ?, 'x', ?)
      ON CONFLICT (key) DO UPDATE SET status = excluded.status, owner = excluded.owner, due = excluded.due`,
      key(n),
      seller,
      level,
      status,
      owner,
      at,
      due,
    ],
    ["INSERT INTO events VALUES (?, 'changed', ?, 'tx', 1, 'x', '{}')", String(++events).padStart(10, '0'), key(n)],
  ]);
}

/** Answers every call with `answer`, and remembers which invoices it was asked to read. */
function fakeRelay(answer: (key: string) => RelayResult = () => ({ success: true, hash: 'h', status: 'confirmed' })) {
  const asked: string[] = [];
  const relay: Relay = async ({ func, auth }) => {
    const call = readCall(func)!;
    expect(call).toMatchObject({ contract: PASSPORT, fn: 'observe' });
    expect(auth).toHaveLength(0);
    const k = Buffer.from(scValToNative(call.args[0]!) as Uint8Array).toString('hex');
    asked.push(k);
    return answer(k);
  };
  return { relay, asked };
}

describe('keep', () => {
  let db: Db;
  beforeEach(() => {
    db = openSqlite();
    events = 0;
  });

  it('reads each financed invoice once, and leaves out unfinanced and load-test invoices', async () => {
    await invoice(db, 1, {});
    await invoice(db, 2, { owner: null, status: 0 });
    await invoice(db, 3, { seller: 'LOAD' });
    const { relay, asked } = fakeRelay();
    expect(await keep(db, relay, PASSPORT, { skip: ['LOAD'], now: NOW })).toMatchObject({
      watched: 1,
      observed: [{ key: key(1), tx: 'h' }],
    });
    expect(asked).toEqual([key(1)]);
    expect(await keep(db, relay, PASSPORT, { skip: ['LOAD'], now: NOW })).toMatchObject({ watched: 0, observed: [] });
    expect(asked).toHaveLength(1);
  });

  it('reads an invoice again when it is paid, and once when its due date passes', async () => {
    await invoice(db, 1, {});
    await invoice(db, 2, { due: NOW + 100 });
    const { relay, asked } = fakeRelay();
    await keep(db, relay, PASSPORT, { now: NOW });
    // The one that falls due first goes first.
    expect(asked).toEqual([key(2), key(1)]);

    await invoice(db, 1, { status: 3 });
    await keep(db, relay, PASSPORT, { now: NOW });
    expect(asked.slice(2)).toEqual([key(1)]);

    // Still inside the margin for ledger time: not yet.
    await keep(db, relay, PASSPORT, { now: NOW + 200 });
    expect(asked).toHaveLength(3);
    await keep(db, relay, PASSPORT, { now: NOW + 1000 });
    expect(asked.slice(3)).toEqual([key(2)]);
    await keep(db, relay, PASSPORT, { now: NOW + 2000 });
    expect(asked).toHaveLength(4);
    expect(await db.all('SELECT key, status, late FROM watch ORDER BY key')).toEqual([
      { key: key(1), status: 3, late: 0 },
      { key: key(2), status: 1, late: 1 },
    ]);
  });

  it('sends a few readings a run, changed invoices first', async () => {
    for (const n of [1, 2]) await invoice(db, n, {});
    const { relay, asked } = fakeRelay();
    await keep(db, relay, PASSPORT, { now: NOW });
    await invoice(db, 0, {});
    await invoice(db, 2, { status: 3 });
    await keep(db, relay, PASSPORT, { now: NOW, limit: 1 });
    expect(asked).toEqual([key(1), key(2), key(2)]);
  });

  it('tries a failed reading again, up to a limit', async () => {
    await invoice(db, 1, {});
    const { relay, asked } = fakeRelay(() => ({
      success: false,
      why: 'refused',
      error: 'The contract refused this call with its error 4.',
    }));
    for (let i = 0; i < 7; i++) await keep(db, relay, PASSPORT, { now: NOW });
    expect(asked).toHaveLength(5);
    expect(await db.all('SELECT status, tries FROM watch')).toEqual([{ status: -1, tries: 5 }]);
    // Once the invoice changes, it is tried again.
    await invoice(db, 1, { status: 3 });
    await keep(db, relay, PASSPORT, { now: NOW });
    expect(asked).toHaveLength(6);
    for (let i = 0; i < 7; i++) await keep(db, relay, PASSPORT, { now: NOW });
    const before = asked.length;
    await keep(db, relay, PASSPORT, { now: NOW });
    expect(asked).toHaveLength(before);
    // And in any case the next day.
    await keep(db, relay, PASSPORT, { now: NOW + 86_400 });
    expect(asked).toHaveLength(before + 1);
  });

  it('does not give up on any invoice because the network was down', async () => {
    for (const n of [1, 2]) await invoice(db, n, {});
    const down = fakeRelay(() => ({ success: false, why: 'lost', error: 'relayer answered 502' }));
    for (let i = 0; i < 9; i++) await keep(db, down.relay, PASSPORT, { now: NOW });
    expect(down.asked).toHaveLength(18);
    const { relay, asked } = fakeRelay();
    await keep(db, relay, PASSPORT, { now: NOW });
    expect(asked).toHaveLength(2);
    // One that fails while others get through is counted, so it cannot hold up the queue for ever.
    await invoice(db, 1, { status: 3 });
    await invoice(db, 2, { status: 3 });
    const partly = fakeRelay((k) =>
      k === key(1)
        ? { success: false, why: 'rejected', error: 'odd' }
        : { success: true, hash: 'h', status: 'confirmed' },
    );
    await keep(db, partly.relay, PASSPORT, { now: NOW });
    expect(await db.all('SELECT tries FROM watch ORDER BY key')).toEqual([{ tries: 1 }, { tries: 0 }]);
  });

  it('leaves out invoices that nobody has proven, which the passport refuses', async () => {
    await invoice(db, 1, { level: 0 });
    await invoice(db, 2, { level: 1 });
    const { relay, asked } = fakeRelay();
    await keep(db, relay, PASSPORT, { now: NOW });
    expect(asked).toEqual([key(2)]);
  });

  it('shows a new passport everything again', async () => {
    const NEXT = 'CA2RTGJ4OCILALUAE65CJXN7Y7BWLSAO4M2URZAIUSA5JVML4KFP25FG';
    await invoice(db, 1, {});
    const first = fakeRelay();
    await keep(db, first.relay, PASSPORT, { now: NOW });
    const asked: string[] = [];
    const next: Relay = async ({ func }) => {
      asked.push(readCall(func)!.contract);
      return { success: true, hash: 'n', status: 'confirmed' };
    };
    await keep(db, next, NEXT, { now: NOW });
    await keep(db, next, NEXT, { now: NOW });
    expect(asked).toEqual([NEXT]);
  });

  it('shows a new passport every financed invoice at once, however many events there are', async () => {
    const NEXT = 'CA2RTGJ4OCILALUAE65CJXN7Y7BWLSAO4M2URZAIUSA5JVML4KFP25FG';
    for (const n of [1, 2, 3]) await invoice(db, n, {});
    await invoice(db, 4, { owner: null, status: 0 });
    await invoice(db, 5, { seller: 'LOAD' });
    const { relay } = fakeRelay();
    await keep(db, relay, PASSPORT, { skip: ['LOAD'], now: NOW, page: 1, limit: 0 });
    expect(await db.all('SELECT key FROM watch ORDER BY key')).toEqual([1, 2, 3].map((n) => ({ key: key(n) })));
    expect((await keep(db, relay, NEXT, { skip: ['LOAD'], now: NOW, page: 1, limit: 0 })).watched).toBe(3);
    // Later events are still followed one page at a time.
    await invoice(db, 6, {});
    expect((await keep(db, relay, NEXT, { skip: ['LOAD'], now: NOW, page: 1, limit: 0 })).watched).toBe(1);
  });

  it('reads the newest invoice before an old backlog, unless one is about to fall due', async () => {
    await invoice(db, 1, { due: NOW - 9_000_000, at: '2026-11-01' });
    await invoice(db, 2, { due: NOW + 9_000_000, at: '2026-12-24' });
    await invoice(db, 3, { due: NOW + 8_000_000, at: '2026-12-01' });
    await invoice(db, 4, { due: NOW + 100, at: '2026-12-02' });
    const { relay, asked } = fakeRelay();
    await keep(db, relay, PASSPORT, { now: NOW, limit: 4 });
    expect(asked).toEqual([4, 2, 3, 1].map(key));
  });

  it('reads the invoice that falls due first', async () => {
    await invoice(db, 1, { due: NOW + 9000 });
    await invoice(db, 2, { due: NOW + 100 });
    const { relay, asked } = fakeRelay();
    await keep(db, relay, PASSPORT, { now: NOW, limit: 1 });
    expect(asked).toEqual([key(2)]);
  });

  it('reads the events in pages and keeps its place', async () => {
    const { relay } = fakeRelay();
    await keep(db, relay, PASSPORT, { now: NOW });
    for (const n of [1, 2, 3]) await invoice(db, n, {});
    expect((await keep(db, relay, PASSPORT, { now: NOW, page: 2, limit: 0 })).watched).toBe(2);
    expect((await keep(db, relay, PASSPORT, { now: NOW, page: 2, limit: 0 })).watched).toBe(1);
    expect((await keep(db, relay, PASSPORT, { now: NOW, page: 2, limit: 0 })).watched).toBe(0);
  });
});
