import { beforeEach, describe, expect, it } from 'vitest';
import { Keypair, scValToNative, type xdr } from '@stellar/stellar-sdk';
import { STAY_OPEN, payOldest } from '../src/buyer.ts';
import { readCall } from '../src/chain.ts';
import type { Db } from '../src/db.ts';
import type { Relay } from '../src/relay.ts';
import { openSqlite } from '../src/sqlite.ts';

const REGISTRY = 'CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ';
const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const COVER = 'CA2RTGJ4OCILALUAE65CJXN7Y7BWLSAO4M2URZAIUSA5JVML4KFP25FG';
const VAULT = 'CA4YZWX2MW4IUPRXNUIH7TYEXPF4AAVLIJCU4U72C3NQRXNH3F55PH63';
const contracts = { registry: REGISTRY, tokens: { USDC }, vault: VAULT, cover: COVER };
const treasury = Keypair.random();
const NOW = 1_800_000_000,
  DAY = 86_400;
const key = (n: number) => n.toString(16).padStart(64, '0');

/** Invoice `n` was registered `age` hours ago. */
const invoice = (
  db: Db,
  n: number,
  {
    age = 10 + n,
    status = 1,
    test = 1,
    owed = 10_0000000n,
    paid = 0n,
    due = NOW + DAY,
    owner = VAULT,
    token = USDC,
  } = {},
) =>
  db.batch([
    [
      `INSERT INTO records (key, seller, level, jurisdiction, face, currency, test_key, status, offered, owner, token, advance, owed, paid,
    external, registered_at, last_event, due) VALUES (?, 'S', 3, 0, '1', 'INR', ?, ?, 0, ?, ?, '1', ?, ?, 0, ?, 'x', ?)`,
      key(n),
      test,
      status,
      owner,
      token,
      String(owed),
      String(paid),
      new Date((NOW - age * 3600) * 1000).toISOString(),
      due,
    ],
  ]);

describe('payOldest', () => {
  let db: Db;
  let sent: string[];
  const lists: { positions: number[]; promises: number[] } = { positions: [], promises: [] };
  const chain = {
    read: async (func: xdr.HostFunction) =>
      lists[readCall(func)!.fn as 'positions'].map((n) => ({ key: Buffer.from(key(n), 'hex') })) as never,
    signed: async (func: xdr.HostFunction, who: Keypair) => {
      expect(who).toBe(treasury);
      return { func, auth: [{} as never] };
    },
  };
  const relay: Relay = async ({ func, auth }) => {
    const { contract, fn, args } = readCall(func)!;
    const at = fn === 'pay' ? 1 : 0;
    const n = Number(BigInt(`0x${Buffer.from(scValToNative(args[at]!) as Uint8Array).toString('hex')}`));
    expect(auth).toHaveLength(fn === 'pay' ? 1 : 0);
    if (fn === 'pay')
      expect([contract, scValToNative(args[0]!), scValToNative(args[3]!)]).toEqual([
        REGISTRY,
        treasury.publicKey(),
        USDC,
      ]);
    sent.push(
      fn === 'pay' ? `pay ${n} ${scValToNative(args[2]!)}` : `${contract === VAULT ? 'vault' : 'cover'} ${fn} ${n}`,
    );
    return { success: true, hash: 'h', status: 'confirmed' };
  };
  const run = (options = {}) => payOldest(db, chain, relay, treasury, contracts, { now: NOW, ...options });
  beforeEach(() => {
    db = openSqlite();
    sent = [];
    lists.positions = [];
    lists.promises = [];
  });
  const range = (n: number, from = 1) => Array.from({ length: n }, (_, i) => i + from);

  it('leaves the newest entries alone', async () => {
    lists.positions = range(STAY_OPEN);
    for (const n of lists.positions) await invoice(db, n);
    expect(await run()).toEqual({ paid: [], failed: [] });
    expect(sent).toEqual([]);
  });

  it('pays what is left on the oldest invoices of a crowded pool, a few at a time, and tells the pool', async () => {
    lists.positions = range(STAY_OPEN + 5);
    for (const n of lists.positions)
      await invoice(db, n, { paid: n === 13 ? 4_0000000n : 0n, status: n === 13 ? 2 : 1 });
    await run({ limit: 2 });
    expect(sent).toEqual(['pay 13 60000000', 'vault settle 13', 'pay 12 100000000', 'vault settle 12']);
  });

  it('makes room in both pools in turn', async () => {
    lists.positions = range(STAY_OPEN + 4);
    lists.promises = range(STAY_OPEN + 4, 101);
    for (const n of [...lists.positions, ...lists.promises])
      await invoice(db, n, { age: 10 + (n % 100), owner: n > 100 ? 'VISITOR' : VAULT });
    await run();
    expect(sent.filter((s) => s.startsWith('pay')).map((s) => s.split(' ')[1])).toEqual(['12', '112', '11']);
    expect(sent).toContain('cover end 112');
  });

  it('never pays a real invoice, a large one, one in another token or one somebody may be busy with', async () => {
    lists.positions = range(STAY_OPEN + 5);
    for (const n of range(STAY_OPEN)) await invoice(db, n, { age: 0 });
    await invoice(db, 9, { age: 1 });
    await invoice(db, 10, { test: 0 });
    await invoice(db, 11, { owed: 51_0000000n });
    await invoice(db, 12, { token: 'EURC' });
    await invoice(db, 13, { status: 4 });
    expect((await run()).paid).toEqual([]);
  });

  it('pays invoices the pool lost money on, after the loss has shown for a day', async () => {
    await invoice(db, 1, { owner: COVER, due: NOW - 2 * DAY });
    await invoice(db, 2, { owner: COVER, due: NOW - 100 });
    await run();
    expect(sent).toEqual(['pay 1 100000000', 'cover end 1']);
  });

  it('is not held up by large invoices that it never pays', async () => {
    const large = { owed: 51_0000000n };
    lists.positions = range(STAY_OPEN + 4);
    for (const n of lists.positions) await invoice(db, n, n > STAY_OPEN + 1 ? large : {});
    for (const n of [101, 102, 103]) await invoice(db, n, { ...large, owner: COVER, due: NOW - 9 * DAY });
    await invoice(db, 104, { owed: 90_0000000n, paid: 80_0000000n, status: 2, owner: COVER, due: NOW - 2 * DAY });
    await run();
    expect(sent.filter((s) => s.startsWith('pay'))).toEqual(['pay 9 100000000', 'pay 104 100000000']);
  });

  it('goes on after a payment that fails', async () => {
    lists.positions = range(STAY_OPEN + 2);
    for (const n of lists.positions) await invoice(db, n);
    const broke = {
      ...chain,
      signed: async (func: xdr.HostFunction, who: Keypair) => {
        if (scValToNative(readCall(func)!.args[1]!).at(-1) === 10) throw new Error('no money\nmore');
        return chain.signed(func, who);
      },
    };
    expect(await payOldest(db, broke, relay, treasury, contracts, { now: NOW })).toEqual({
      paid: [key(9)],
      failed: [{ key: key(10), error: 'no money' }],
    });
  });
});
