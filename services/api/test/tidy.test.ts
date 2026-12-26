import { beforeEach, describe, expect, it } from 'vitest';
import { scValToNative } from '@stellar/stellar-sdk';
import { readCall } from '../src/chain.ts';
import type { Db } from '../src/db.ts';
import type { Relay } from '../src/relay.ts';
import { openSqlite } from '../src/sqlite.ts';
import { tidy } from '../src/tidy.ts';

const COVER = 'CA2RTGJ4OCILALUAE65CJXN7Y7BWLSAO4M2URZAIUSA5JVML4KFP25FG';
const VAULT = 'CA4YZWX2MW4IUPRXNUIH7TYEXPF4AAVLIJCU4U72C3NQRXNH3F55PH63';
const NOW = 1_800_000_000,
  DAY = 86_400;
const key = (n: number) => n.toString(16).padStart(64, '0');
const entry = (n: number, due: number) => ({ key: Buffer.from(key(n), 'hex'), due: BigInt(due) });

const invoice = (db: Db, n: number, status: number, { owner = 'F', owed = 100, paid = 0 } = {}) =>
  db.batch([
    [
      `INSERT INTO records (key, seller, level, jurisdiction, face, currency, test_key, status, offered, owner, token, advance, owed, paid,
    external, registered_at, last_event, due) VALUES (?, 'S', 3, 0, '1', 'INR', 1, ?, 0, ?, 'T', '1', ?, ?, 0, 'x', 'x', 0)`,
      key(n),
      status,
      owner,
      String(owed),
      String(paid),
    ],
  ]);
const number = (arg: Parameters<typeof scValToNative>[0]) =>
  Number(BigInt(`0x${Buffer.from(scValToNative(arg) as Uint8Array).toString('hex')}`));
/** A function answers by the number of the invoice asked about. */
const chain = (answers: Record<string, unknown>) => ({
  read: async <T>(func: Parameters<typeof readCall>[0]) => {
    const { fn, args } = readCall(func)!;
    const answer = answers[fn];
    return (typeof answer === 'function' ? answer(number(args[0]!)) : answer) as T;
  },
});
const rules = { wait: 60n, claim_window: BigInt(DAY) };

describe('tidy', () => {
  let db: Db;
  let sent: string[];
  const relay: Relay = async ({ func, auth }) => {
    expect(auth).toHaveLength(0);
    const { contract, fn, args } = readCall(func)!;
    sent.push(`${contract === COVER ? 'cover' : 'vault'} ${fn} ${number(args[0]!)}`);
    return { success: true, hash: 'h', status: 'confirmed' };
  };
  beforeEach(() => {
    db = openSqlite();
    sent = [];
  });

  it('ends cover on closed invoices and cover nobody claimed in time, and nothing else', async () => {
    await invoice(db, 1, 3); // paid
    await invoice(db, 2, 1); // open, long past its claim window
    await invoice(db, 3, 1); // open, can still be claimed
    await invoice(db, 4, 4); // disputed: the contract keeps its cover
    const promises = [entry(1, NOW + DAY), entry(2, NOW - 2 * DAY), entry(3, NOW - DAY), entry(4, NOW - 2 * DAY)];
    const done = await tidy(db, chain({ promises, rules }), relay, { cover: COVER }, { now: NOW });
    expect(sent).toEqual(['cover end 1', 'cover end 2']);
    expect(done).toEqual({ ended: [key(1), key(2)], settled: [], failed: [] });
  });

  it('ends cover that its holder left behind with the invoice', async () => {
    for (const n of [1, 2, 3]) await invoice(db, n, 1, { owner: 'NEW' });
    const handed = (n: number): [string, ...string[]] => [
      `INSERT INTO events (id, type, key, tx, ledger, at, data) VALUES (?, 'transferred', ?, 'x', 1, 'x', '{}')`,
      `e${n}`,
      key(n),
    ];
    await db.batch([handed(1), handed(2)]);
    const promises = [1, 2, 3].map((n) => entry(n, NOW + DAY));
    const cover = (n: number) => {
      // Only one that was handed over is worth a question to the network.
      expect(n).not.toBe(3);
      return { state: 0, holder: n === 1 ? 'OLD' : 'NEW' };
    };
    await tidy(db, chain({ promises, rules, cover }), relay, { cover: COVER }, { now: NOW });
    expect(sent).toEqual(['cover end 1']);
  });

  it('settles vault positions that are closed or more than 30 days late, a few at a time', async () => {
    for (const n of [1, 2, 3, 4]) await invoice(db, n, n === 4 ? 1 : 3);
    const positions = [entry(4, NOW - 29 * DAY), entry(1, 0), entry(2, 0), entry(3, 0)];
    await tidy(db, chain({ positions }), relay, { vault: VAULT }, { now: NOW, limit: 2 });
    expect(sent).toEqual(['vault settle 1', 'vault settle 2']);
  });

  it('tells the pool what came in on invoices it paid for', async () => {
    const owner = COVER;
    await invoice(db, 1, 3, { owner, paid: 100 }); // paid, the pool still counts the debt
    await invoice(db, 2, 2, { owner, paid: 40 }); // paid in part, not yet counted
    await invoice(db, 3, 2, { owner, paid: 40 }); // paid in part, counted before
    await invoice(db, 4, 3, { owner, paid: 100 }); // paid and counted: the cover is over
    await invoice(db, 5, 1, { owner }); // nothing came in
    const covers: Record<number, object> = {
      1: { state: 1, owing: 100n },
      2: { state: 1, owing: 100n },
      3: { state: 1, owing: 60n },
      4: { state: 3, owing: 0n },
    };
    const cover = (n: number) => {
      expect(n).not.toBe(5);
      return covers[n];
    };
    const done = await tidy(db, chain({ promises: [], rules, cover }), relay, { cover: COVER }, { now: NOW });
    expect(sent.sort()).toEqual(['cover end 1', 'cover end 2']);
    expect(done.failed).toEqual([]);
  });

  it('tells the vault what came in on invoices it gave up on', async () => {
    await invoice(db, 1, 3, { owner: VAULT, paid: 100 }); // settled in the usual way, never given up on
    await invoice(db, 2, 2, { owner: VAULT, paid: 10 }); // given up on, then paid in part
    await invoice(db, 3, 2, { owner: VAULT, paid: 10 }); // the same, and counted before
    const written_off = (n: number) => (({ 2: { owed: 100n }, 3: { owed: 90n } }) as Record<number, object>)[n];
    await tidy(db, chain({ positions: [], written_off }), relay, { vault: VAULT }, { now: NOW });
    expect(sent).toEqual(['vault settle 2']);
  });

  it('comes round to every invoice, also when many newer ones were closed since', async () => {
    for (let n = 1; n <= 30; n++) await invoice(db, n, 3, { owner: VAULT, paid: 100 });
    await db.batch([['UPDATE records SET last_event = key']]);
    const written_off = (n: number) => (n === 1 ? { owed: 100n } : undefined);
    for (let hour = 0; hour < 7; hour++)
      await tidy(db, chain({ positions: [], written_off }), relay, { vault: VAULT }, { now: NOW + hour * 3_600 });
    expect(sent).toEqual(['vault settle 1']);
  });

  it('reports a refusal and goes on', async () => {
    await invoice(db, 1, 3);
    await invoice(db, 2, 3);
    let first = true;
    const flaky: Relay = async (call) => {
      if (first) {
        first = false;
        return { success: false, why: 'rejected', error: 'no' };
      }
      return relay(call);
    };
    const done = await tidy(
      db,
      chain({ promises: [entry(1, NOW), entry(2, NOW)], rules }),
      flaky,
      { cover: COVER },
      { now: NOW },
    );
    expect(done).toMatchObject({ ended: [key(2)], failed: [{ key: key(1), error: 'no' }] });
  });

  it('does nothing without the contracts', async () => {
    expect(await tidy(db, chain({}), relay, {}, { now: NOW })).toEqual({ ended: [], settled: [], failed: [] });
  });
});
