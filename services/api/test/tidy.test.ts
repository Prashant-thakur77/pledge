import { beforeEach, describe, expect, it } from 'vitest';
import { scValToNative } from '@stellar/stellar-sdk';
import { readCall } from '../src/chain.ts';
import type { Db } from '../src/db.ts';
import type { Relay } from '../src/relay.ts';
import { openSqlite } from '../src/sqlite.ts';
import { tidy } from '../src/tidy.ts';

const COVER = 'CA2RTGJ4OCILALUAE65CJXN7Y7BWLSAO4M2URZAIUSA5JVML4KFP25FG';
const VAULT = 'CA4YZWX2MW4IUPRXNUIH7TYEXPF4AAVLIJCU4U72C3NQRXNH3F55PH63';
const NOW = 1_800_000_000, DAY = 86_400;
const key = (n: number) => n.toString(16).padStart(64, '0');
const entry = (n: number, due: number) => ({ key: Buffer.from(key(n), 'hex'), due: BigInt(due) });

const invoice = (db: Db, n: number, status: number) => db.batch([[
  `INSERT INTO records (key, seller, level, jurisdiction, face, currency, test_key, status, offered, owner, token, advance, owed, paid,
    external, registered_at, last_event, due) VALUES (?, 'S', 3, 0, '1', 'INR', 1, ?, 0, 'F', 'T', '1', '1', '0', 0, 'x', 'x', 0)`, key(n), status,
]]);
const chain = (answers: Record<string, unknown>) => ({
  read: async <T>(func: Parameters<typeof readCall>[0]) => answers[readCall(func)!.fn] as T,
});
const rules = { wait: 60n, claim_window: BigInt(DAY) };

describe('tidy', () => {
  let db: Db;
  let sent: string[];
  const relay: Relay = async ({ func, auth }) => {
    expect(auth).toHaveLength(0);
    const { contract, fn, args } = readCall(func)!;
    sent.push(`${contract === COVER ? 'cover' : 'vault'} ${fn} ${Number(BigInt(`0x${Buffer.from(scValToNative(args[0]!) as Uint8Array).toString('hex')}`))}`);
    return { success: true, hash: 'h', status: 'confirmed' };
  };
  beforeEach(() => { db = openSqlite(); sent = []; });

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

  it('settles vault positions that are closed or more than 30 days late, a few at a time', async () => {
    for (const n of [1, 2, 3, 4]) await invoice(db, n, n === 4 ? 1 : 3);
    const positions = [entry(4, NOW - 29 * DAY), entry(1, 0), entry(2, 0), entry(3, 0)];
    await tidy(db, chain({ positions }), relay, { vault: VAULT }, { now: NOW, limit: 2 });
    expect(sent).toEqual(['vault settle 1', 'vault settle 2']);
  });

  it('reports a refusal and goes on', async () => {
    await invoice(db, 1, 3);
    await invoice(db, 2, 3);
    let first = true;
    const flaky: Relay = async (call) => {
      if (first) { first = false; return { success: false, error: 'no' }; }
      return relay(call);
    };
    const done = await tidy(db, chain({ promises: [entry(1, NOW), entry(2, NOW)], rules }), flaky, { cover: COVER }, { now: NOW });
    expect(done).toMatchObject({ ended: [key(2)], failed: [{ key: key(1), error: 'no' }] });
  });

  it('does nothing without the contracts', async () => {
    expect(await tidy(db, chain({}), relay, {}, { now: NOW })).toEqual({ ended: [], settled: [], failed: [] });
  });
});
