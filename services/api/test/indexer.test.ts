import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import type { Context } from '../src/context.ts';
import type { Db } from '../src/db.ts';
import type { RpcEvent } from '../src/fold.ts';
import { sync } from '../src/indexer.ts';
import type { Rpc } from '../src/rpc.ts';
import { openSqlite } from '../src/sqlite.ts';

const KEY = 'cd'.repeat(32);
const id = (ledger: number, n = 0) =>
  `${String(BigInt(ledger) << 32n).padStart(19, '0')}-${String(n).padStart(10, '0')}`;
const event = (ledger: number, type: string, topics: object[], value: { [k: string]: object }): RpcEvent => ({
  id: id(ledger),
  ledger,
  ledgerClosedAt: `2026-01-01T00:00:${String(ledger % 60).padStart(2, '0')}Z`,
  txHash: `tx${ledger}`,
  topicJson: [{ symbol: type }, ...topics] as never,
  valueJson: { map: Object.entries(value).map(([k, val]) => ({ key: { symbol: k }, val })) } as never,
});
const history = [
  event(10, 'bound', [{ bytes: 'ee' }], { account: { address: 'SELLER' } }),
  event(11, 'registered', [{ bytes: KEY }, { address: 'SELLER' }], {
    level: { u32: 3 },
    jurisdiction: { u32: 0 },
    face: { i128: '89762' },
    currency: { symbol: 'INR' },
    test_key: { bool: true },
  }),
  event(12, 'asked', [{ bytes: KEY }], { open: { bool: true } }),
  event(13, 'pledged', [{ bytes: KEY }, { address: 'FACTOR' }], {
    advance: { i128: '800' },
    owed: { i128: '1000' },
    token: { address: 'USDC' },
    external: { bool: false },
  }),
  event(14, 'paid', [{ bytes: KEY }, { address: 'FACTOR' }], {
    payer: { address: 'B' },
    amount: { i128: '400' },
    total_paid: { i128: '400' },
  }),
];

/** How the register has the invoice in a ledger. */
const stateIn = (ledger: number) => ({
  ...(ledger < 13
    ? { status: 0, owner: null, token: null, advance: '0', owed: '0' }
    : { status: ledger < 14 ? 1 : 2, owner: 'FACTOR', token: 'USDC', advance: '800', owed: '1000' }),
  paid: ledger < 14 ? '0' : '400',
});
/** Serves `history` up to `latest`, at most `size` events at a time. */
const fakeRpc = (latest: number, size = 100): Rpc =>
  ({
    health: async () => ({ latestLedger: latest, oldestLedger: 1 }),
    records: async (_: string, keys: string[]) =>
      new Map(keys.map((key) => [key, { key, buyer_ref: 'ff', issued: '1', due: '2', ...stateIn(latest) }])),
    events: async (_: string, from: { cursor?: string }) => {
      const events = history.filter((e) => e.ledger <= latest && e.id > (from.cursor ?? '')).slice(0, size);
      const end =
        events.length === size
          ? events.at(-1)!.id
          : `${(BigInt(latest + 1) << 32n) - 1n}`.padStart(19, '0') + '-4294967295';
      return { events, cursor: end, latestLedger: latest, oldestLedger: 1 };
    },
  }) as unknown as Rpc;

describe('sync', () => {
  let db: Db;
  beforeEach(() => {
    db = openSqlite();
  });
  const record = async () => (await db.all('SELECT * FROM records'))[0];

  it('copies the history, with details that events leave out', async () => {
    expect(await sync(db, fakeRpc(14), 'C', 5)).toMatchObject({ events: 5, complete: true });
    expect(await record()).toMatchObject({
      key: KEY,
      seller: 'SELLER',
      owner: 'FACTOR',
      status: 2,
      paid: '400',
      face: '89762',
      test_key: 1,
      buyer_ref: 'ff',
      due: 2,
    });
    expect(await db.all('SELECT * FROM bindings')).toMatchObject([{ id: 'ee', account: 'SELLER' }]);
  });

  it('gives the same result in pages, and continues where it stopped', async () => {
    await sync(db, fakeRpc(12), 'C', 5);
    expect(await record()).toMatchObject({ status: 0, offered: 1 });
    await sync(db, fakeRpc(14, 1), 'C', 5, 10);
    expect(await record()).toMatchObject({ status: 2, offered: 0 });
    expect(await db.all('SELECT * FROM events')).toHaveLength(5);
  });

  it('never goes back when an older page is written last', async () => {
    await sync(db, fakeRpc(14), 'C', 5);
    await db.batch([["DELETE FROM meta WHERE k = 'cursor'"]]);
    await sync(db, fakeRpc(12), 'C', 5);
    expect(await record()).toMatchObject({ status: 2, paid: '400' });
  });

  it('still shows new invoices while the database takes no writes', async () => {
    await sync(db, fakeRpc(10), 'C', 5);
    const full = {
      ...db,
      batch: async () => {
        throw new Error('D1_ERROR: daily row write limit');
      },
    };
    const ctx = { db: full, rpc: fakeRpc(14), deployment: { registry: 'C', ledger: 5 }, allow: async () => true };
    await db.batch([["UPDATE meta SET v = '0' WHERE k = 'synced_at'"]]);
    const app = createApp(() => ctx as unknown as Context);
    const get = async (path: string) => (await app.request(path)).json() as Promise<{ [k: string]: unknown }>;
    expect((await get('/api/records?seller=SELLER')).records).toMatchObject([
      { key: KEY, owner: 'FACTOR', status: 2, due: 2 },
    ]);
    expect((await get('/api/records?status=0')).records).toEqual([]);
    expect((await get('/api/records?buyer=x&buyer_ref=ff')).records).toHaveLength(1);
    const one = await get(`/api/records/${KEY}`);
    expect(one.record).toMatchObject({ paid: '400' });
    expect(one.events).toHaveLength(4);
    expect(await db.all('SELECT * FROM records')).toHaveLength(0);
  });

  describe('after a long sleep', () => {
    /** The RPC has dropped everything up to `oldest`, and refuses a cursor from before it. */
    const forgetful = (latest: number, oldest: number): Rpc => {
      const rpc = fakeRpc(latest);
      return {
        ...rpc,
        health: async () => ({ latestLedger: latest, oldestLedger: oldest }),
        events: async (contract: string, from: { cursor?: string; startLedger?: number }) => {
          const start = from.cursor ? Number(BigInt(from.cursor.split('-')[0]!) >> 32n) : from.startLedger!;
          if (start <= oldest) throw new Error('RPC getEvents: startLedger must be within the ledger range');
          return rpc.events(contract, from.cursor ? { cursor: from.cursor } : { cursor: id(start - 1, 9) }, 100);
        },
      } as unknown as Rpc;
    };
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });
    const health = async () => {
      const ctx = { db, rpc: fakeRpc(14), deployment: { registry: 'C', ledger: 5 }, allow: async () => true };
      const r = await createApp(() => ctx as unknown as Context).request('/api/health');
      return (await r.json()) as { ok: boolean; gap?: object };
    };

    it('goes on from the oldest events there are, and says which ones it missed', async () => {
      await sync(db, fakeRpc(11), 'C', 5);
      expect(await record()).toMatchObject({ status: 0 });
      expect(await sync(db, forgetful(14, 12), 'C', 5)).toMatchObject({ events: 2, complete: true });
      expect(await record()).toMatchObject({ status: 2, paid: '400' });
      expect(await health()).toMatchObject({ ok: true, gap: { after: 11, before: 13 } });
      // It does not start over the next time.
      expect(await sync(db, forgetful(14, 12), 'C', 5)).toMatchObject({ events: 0, complete: true });
    });

    it('takes from the ledger what the missed events did to an invoice', async () => {
      await sync(db, fakeRpc(12), 'C', 5);
      expect(await record()).toMatchObject({ status: 0, offered: 1 });
      // The sale is among the lost events, and nothing came after it.
      await sync(db, forgetful(13, 13), 'C', 5);
      expect(await record()).toMatchObject({ status: 1, offered: 0, owner: 'FACTOR', owed: '1000' });
      // Its history here has no sale, so the events alone would call it paid by the first part payment.
      await sync(db, forgetful(14, 12), 'C', 5);
      expect(await record()).toMatchObject({ status: 2, owner: 'FACTOR', owed: '1000', paid: '400' });
    });

    it('does not take every error of the RPC for that', async () => {
      await sync(db, fakeRpc(14), 'C', 5);
      const broken = {
        ...fakeRpc(14),
        events: async () => {
          throw new Error('RPC getEvents: HTTP 503');
        },
      } as unknown as Rpc;
      await expect(sync(db, broken, 'C', 5)).rejects.toThrow('503');
      expect(await health()).not.toHaveProperty('gap');
    });

    it('is seen in the health of the service', async () => {
      expect(await health()).toEqual({ ok: false });
      await sync(db, fakeRpc(14), 'C', 5);
      expect(await health()).toMatchObject({ ok: true });
      await db.batch([["UPDATE meta SET v = ? WHERE k = 'synced_at'", String(Date.now() - 16 * 60_000)]]);
      expect(await health()).toMatchObject({ ok: false });
    });
  });
});
