// Everything the service answers from its index and from the contracts, also when one of the two is silent.
import { scValToNative, xdr } from '@stellar/stellar-sdk';
import { Status, ackKey, fromHex, toHex } from '@pledge/sdk';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import { NoAnswer, readCall } from '../src/chain.ts';
import type { Context } from '../src/context.ts';
import { GIFTS_PER_DAY } from '../src/demo.ts';
import { markLoadTests } from '../src/indexer.ts';
import { REGISTRY, USDC, setup, someone } from './server.ts';

describe('index', () => {
  it('does not keep readers waiting for a slow update', async () => {
    const { app } = setup({ rpc: { health: () => new Promise(() => {}) } as unknown as Context['rpc'] });
    const start = Date.now();
    expect(await (await app.request('/api/records')).json()).toEqual({ records: [] });
    expect(Date.now() - start).toBeLessThan(4_000);
  });
});

describe('the free check', () => {
  it('tells an invoice that nobody registered from one that is taken', async () => {
    const at = async (status?: Status) => {
      const { app } = setup({
        chain: { read: async () => (status === undefined ? null : { status }) },
      } as unknown as Partial<Context>);
      return (await app.request(`/api/check/${'a'.repeat(64)}`)).json();
    };
    expect(await at()).toEqual({ key: 'a'.repeat(64), status: 'not_registered', free: false });
    expect(await at(Status.Registered)).toMatchObject({ status: 'free', free: true });
    expect(await at(Status.Pledged)).toMatchObject({ status: 'taken', free: false });
    expect(await at(Status.PartiallyPaid)).toMatchObject({ status: 'taken', free: false });
    expect(await at(Status.Disputed)).toMatchObject({ status: 'disputed', free: false });
    for (const over of [Status.Paid, Status.Released, Status.Cancelled])
      expect(await at(over)).toMatchObject({ status: 'closed', free: false });
  });
});

describe('reading', () => {
  it('gives one to a hundred invoices, whatever the reader asks for', async () => {
    const { app, ctx } = setup();
    const limits: unknown[] = [];
    const all = ctx.db.all;
    ctx.db.all = (sql, ...args) => {
      if (/FROM records .*LIMIT/.test(sql)) limits.push(args.at(-1));
      return all(sql, ...args);
    };
    for (const limit of ['-1', '0', '2.7', '1e9', 'x', '']) await app.request(`/api/records?limit=${limit}`);
    // The last two ask for the same list as the second, which is still good.
    expect(limits).toEqual([1, 25, 2, 100]);
  });
  it('takes a filter for what it says', async () => {
    const { app, ctx } = setup();
    ctx.deployment.load_test_sellers = ['LOAD'];
    const add = (key: string, seller: string, status: number, offered: number) =>
      ctx.db.all(
        `INSERT INTO records (key, seller, level, jurisdiction, face, currency, test_key, status, offered, advance, owed, paid, external, registered_at, last_event)
       VALUES (?, ?, 3, 0, '1', 'INR', 1, ?, ?, '0', '0', '0', 0, '2026-12-17T00:00:00Z', '') RETURNING key`,
        key,
        seller,
        status,
        offered,
      );
    await add('a', 'LOAD', 1, 0);
    await add('b', 'S', 0, 1);
    await add('c', 'S', 1, 0);
    // Disputed while it was on offer. The contract keeps the offer, but nobody can buy.
    await add('d', 'S', Status.Disputed, 1);
    await markLoadTests(ctx.db, ['LOAD']);
    const keys = async (query: string) =>
      ((await (await app.request(`/api/records?${query}`)).json()) as { records: { key: string }[] }).records
        .map((r) => r.key)
        .sort()
        .join('');
    for (const off of ['0', 'false', 'no', '']) {
      expect(await keys(`offered=${off}`), off).toBe('abcd');
      expect(await keys(`visitors=${off}`), off).toBe('abcd');
    }
    for (const on of ['1', 'true', 'yes']) {
      expect(await keys(`offered=${on}&visitors=${on}`), on).toBe('b');
      expect(await keys(`offered=${on}`), on).toBe('b');
    }
    // A comma too many does not ask for free invoices, which have the state 0.
    expect([
      await keys('status=1,'),
      await keys('status=,'),
      await keys('status=0,1'),
      await keys('status=%20'),
    ]).toEqual(['ac', '', 'abc', '']);
  });
  it('keeps its own mistakes to itself, and tells visitors theirs', async () => {
    const { app, ctx, post } = setup();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    ctx.db.all = async () => {
      throw new TypeError("Cannot read properties of undefined (reading 'secret')");
    };
    const r = await app.request('/api/blocked');
    expect([r.status, await r.json()]).toEqual([500, { error: 'Something went wrong here. Try again in a minute.' }]);
    expect(errors).toHaveBeenCalledOnce();
    expect(await post('/api/relay', { func: 5 })).toEqual({ status: 400, body: { error: 'expected { func, auth }' } });
    errors.mockRestore();
  });
  it('answers while the network is down', async () => {
    const { app } = setup();
    expect(await (await app.request('/api/stats')).json()).toMatchObject({ invoices: 0, blocked: [] });
    expect((await app.request('/api/records/xyz')).status).toBe(400);
    expect((await app.request('/api/nothing')).status).toBe(404);
  });
  it('never takes silence for a no', async () => {
    const read = async () => {
      throw new NoAnswer('offline');
    };
    const { app, ctx } = setup({ chain: { read } } as unknown as Partial<Context>);
    ctx.deployment.passport = 'CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W';
    const key = 'ab'.repeat(32);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // Nobody can say that an invoice is not registered, or that a buyer has no record, before the contract did.
    const paths = [`/api/records/${key}`, `/api/passport/of/${someone}`, `/api/passport/of/${key}`];
    for (const path of paths) expect((await app.request(path)).status, path).toBe(503);
    await ctx.db.all(
      `INSERT INTO records (key, seller, level, jurisdiction, face, currency, test_key, status, offered, owner, advance, owed, paid, external, registered_at, last_event, buyer_ref)
       VALUES (?, ?, 3, 0, '1', 'INR', 1, 1, 0, 'F', '0', '0', '0', 0, 'x', '', ?) RETURNING key`,
      key,
      someone,
      'cd'.repeat(32),
    );
    const r = await app.request(`/api/records/${key}/standing`);
    expect([r.status, await r.json()]).toEqual([503, { error: expect.stringContaining('did not answer') }]);
    errors.mockRestore();
  });
  it('says an invoice is on its way when the ledger has it and the index does not yet', async () => {
    const onChain = setup({ chain: { read: async () => ({ key: 'x' }) } } as unknown as Partial<Context>);
    const r = await onChain.app.request(`/api/records/${'1'.repeat(64)}`);
    expect(r.status).toBe(202);
    expect(await r.json()).toEqual({ pending: true });
    const nowhere = setup({ chain: { read: async () => null } } as unknown as Partial<Context>);
    expect((await nowhere.app.request(`/api/records/${'1'.repeat(64)}`)).status).toBe(404);
  });
  it('says so too about the standing of an invoice that the index does not know yet, or not fully', async () => {
    const key = '1'.repeat(64);
    const passport = 'CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W';
    const standing = async (record: object | null, fill = async (_: Context) => {}) => {
      const { app, ctx } = setup({ chain: { read: async () => record } } as unknown as Partial<Context>);
      ctx.deployment.passport = passport;
      await fill(ctx);
      const r = await app.request(`/api/records/${key}/standing`);
      return [r.status, await r.json()];
    };
    expect(await standing({ key: 'x' })).toEqual([202, { pending: true }]);
    expect(await standing(null)).toEqual([404, { error: 'This invoice is not in the register.' }]);
    const half = async ({ db }: Context) => {
      await db.all(
        `INSERT INTO records (key, seller, level, jurisdiction, face, currency, test_key, status, offered, advance, owed, paid, external, registered_at, last_event)
         VALUES (?, 'S', 3, 0, '1', 'INR', 1, 0, 0, '0', '0', '0', 0, 'x', '') RETURNING key`,
        key,
      );
    };
    expect(await standing({ key: 'x' }, half)).toEqual([202, { pending: true }]);
  });
  it('knows the standing of an invoice that the database could not store', async () => {
    const key = 'ab'.repeat(32);
    const stamp = `${String(11n << 32n).padStart(19, '0')}-0000000001`;
    const rpc = {
      health: async () => ({ latestLedger: 12, oldestLedger: 1 }),
      records: async () => new Map([[key, { buyer_ref: 'cd'.repeat(32), issued: '1', due: '2' }]]),
      events: async () => ({
        events: [
          {
            id: stamp,
            ledger: 11,
            ledgerClosedAt: '2026-12-24T10:00:00Z',
            txHash: 'tx',
            topicJson: [{ symbol: 'registered' }, { bytes: key }, { address: someone }],
            valueJson: {
              map: Object.entries({
                level: { u32: 3 },
                jurisdiction: { u32: 0 },
                face: { i128: '1' },
                currency: { symbol: 'INR' },
                test_key: { bool: true },
              }).map(([k, val]) => ({ key: { symbol: k }, val })),
            },
          },
        ],
        cursor: stamp,
        latestLedger: 11,
        oldestLedger: 1,
      }),
    };
    const { app, ctx } = setup({ rpc, chain: { read: async () => ({ financed: 1 }) } } as unknown as Partial<Context>);
    ctx.deployment.passport = 'CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W';
    await ctx.db.batch([
      ["INSERT INTO meta VALUES ('cursor', ?)", `${String(5n << 32n).padStart(19, '0')}-0000000001`],
    ]);
    ctx.db.batch = async () => {
      throw new Error('D1_ERROR: daily row write limit');
    };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r = await app.request(`/api/records/${key}/standing`);
    errors.mockRestore();
    expect([r.status, await r.json()]).toMatchObject([200, { buyer: { financed: 1 }, kept: null }]);
  });
  it("reads the payment record of an invoice's buyer and seller, and what cover would cost", async () => {
    const PASSPORT = 'CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W';
    const COVER = 'CA2RTGJ4OCILALUAE65CJXN7Y7BWLSAO4M2URZAIUSA5JVML4KFP25FG';
    const asked: string[] = [];
    let late = false;
    const read = async (func: xdr.HostFunction) => {
      const call = readCall(func)!;
      if (call.fn === 'record') return null;
      const subject = call.fn === 'history' ? String(scValToNative(call.args[0]!)[0]) : '';
      asked.push(`${call.contract === PASSPORT ? 'passport' : 'cover'}.${call.fn}${subject && `(${subject})`}`);
      if (call.fn === 'history')
        return { financed: subject === 'Buyer' ? 2 : 5, paid_by_due: 1, first: 1_800_000_000n };
      if (call.fn === 'names_buyer') return true;
      if (call.fn === 'seen') return { first: 1_799_000_000n, overdue: false, disputed: false, done: false };
      if (call.fn === 'quote' && late) throw new Error('HostError: Error(Contract, #24)');
      if (call.fn === 'quote') return { covered: 8_990_000n, premium: 224_750n, rate_bps: 250 };
      throw new Error('HostError: Error(Contract, #3)');
    };
    const { app, ctx } = setup({ chain: { read } } as unknown as Partial<Context>);
    const key = 'ab'.repeat(32);
    expect((await app.request(`/api/records/${key}/standing`)).status).toBe(404);
    ctx.deployment.passport = PASSPORT;
    ctx.deployment.cover = COVER;
    expect((await app.request(`/api/records/${key}/standing`)).status).toBe(404);
    await ctx.db.all(
      `INSERT INTO records (key, seller, level, jurisdiction, face, currency, test_key, status, offered, owner, advance, owed, paid, external, registered_at, last_event, buyer_ref)
       VALUES (?, ?, 3, 0, '1', 'INR', 1, 1, 0, 'F', '0', '0', '0', 0, 'x', '', ?) RETURNING key`,
      key,
      someone,
      'cd'.repeat(32),
    );
    const r = await app.request(`/api/records/${key}/standing`);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      passport: PASSPORT,
      cover: COVER,
      buyer: { financed: 2, paid_by_due: 1, first: '1800000000' },
      seller: { financed: 5, paid_by_due: 1, first: '1800000000' },
      buyer_named: true,
      seen: { first: '1799000000', overdue: false, disputed: false, done: false },
      held: null,
      quote: { covered: '8990000', premium: '224750', rate_bps: 250 },
      refused: null,
      kept: null,
    });
    expect(asked.sort()).toEqual([
      'cover.cover',
      'cover.quote',
      'passport.history(Buyer)',
      'passport.history(Seller)',
      'passport.names_buyer',
      'passport.seen',
    ]);
    late = true;
    expect(await (await app.request(`/api/records/${key}/standing`)).json()).toMatchObject({
      quote: null,
      refused: 24,
    });
  });
  it('says how many financed invoices the passport has read', async () => {
    const { app, ctx } = setup();
    expect((await app.request('/api/passport')).status).toBe(404);
    ctx.deployment.passport = 'CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W';
    await ctx.db.batch([
      ["INSERT INTO watch (key, status) VALUES ('a', -1)"],
      ["INSERT INTO watch (key, status, at, tx) VALUES ('b', 3, '2026-12-20T21:30:00Z', 'h1')"],
      ["INSERT INTO watch (key, status, at, tx) VALUES ('c', 1, '2026-12-20T21:40:00Z', 'h2')"],
    ]);
    expect(await (await app.request('/api/passport')).json()).toEqual({
      passport: ctx.deployment.passport,
      watched: 3,
      read: 2,
      latest: [
        { key: 'c', at: '2026-12-20T21:40:00Z', tx: 'h2' },
        { key: 'b', at: '2026-12-20T21:30:00Z', tx: 'h1' },
      ],
    });
  });
  it('reads the payment record of an account, as a seller and as a buyer, or of a hashed tax number', async () => {
    const asked: string[] = [];
    const read = async (func: xdr.HostFunction) => {
      const [kind, value] = scValToNative(readCall(func)!.args[0]!) as [string, unknown];
      const who = typeof value === 'string' ? value : Buffer.from(value as Uint8Array).toString('hex');
      asked.push(`${kind}:${who}`);
      return { financed: kind === 'Seller' ? 3 : 1, paid_by_due: 1, first: 5n };
    };
    const { app, ctx } = setup({ chain: { read } } as unknown as Partial<Context>);
    ctx.deployment.passport = 'CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W';
    await ctx.db.batch([['INSERT INTO bindings VALUES (?, ?, ?)', 'ee'.repeat(32), someone, 'x']]);
    const body = (await (await app.request(`/api/passport/of/${someone}`)).json()) as {
      seller: object;
      buyer: { ref: string; via: string; history: object }[];
    };
    expect(body.seller).toEqual({ financed: 3, paid_by_due: 1, first: '5' });
    expect(body.buyer.map((b) => b.via)).toEqual(['account', 'tax number']);
    expect(body.buyer[1]).toEqual({
      ref: 'ee'.repeat(32),
      via: 'tax number',
      history: { financed: 1, paid_by_due: 1, first: '5' },
    });
    expect(asked).toContain(`Seller:${someone}`);
    expect(asked).toContain(`Buyer:${'ee'.repeat(32)}`);
    const ref = (await (await app.request(`/api/passport/of/${'AB'.repeat(32)}`)).json()) as {
      buyer: { ref: string }[];
    };
    expect(ref.buyer[0]!.ref).toBe('ab'.repeat(32));
    expect((await app.request('/api/passport/of/nobody')).status).toBe(400);
  });
  it('tells visitors from load tests', async () => {
    const { app, ctx } = setup();
    ctx.deployment.load_test_sellers = ['LOAD'];
    const add = (key: string, seller: string, test: number) =>
      ctx.db.all(
        `INSERT INTO records (key, seller, level, jurisdiction, face, currency, test_key, status, offered, advance, owed, paid, external, registered_at, last_event)
       VALUES (?, ?, 3, 0, '1', 'INR', ?, 0, 1, '0', '0', '0', 0, '2026-12-17T00:00:00Z', '') RETURNING key`,
        key,
        seller,
        test,
      );
    await add('a', 'LOAD', 1);
    await add('b', someone, 0);
    await markLoadTests(ctx.db, ['LOAD']);
    expect(await (await app.request('/api/stats')).json()).toMatchObject({
      invoices: 2,
      from_load_tests: 1,
      signed_by_a_government: ['b'],
    });
    const keys = async (query: string) =>
      ((await (await app.request(`/api/records?${query}`)).json()) as { records: { key: string }[] }).records.map(
        (r) => r.key,
      );
    expect(await keys('offered=1&visitors=1')).toEqual(['b']);
    expect((await keys('offered=1')).sort()).toEqual(['a', 'b']);
  });
  it('reads the invoices again only after the index changes', async () => {
    const { app, ctx } = setup();
    const scans: string[] = [];
    const all = ctx.db.all;
    ctx.db.all = (sql, ...args) => {
      if (/FROM records/.test(sql)) scans.push(sql);
      return all(sql, ...args);
    };
    const add = (key: string) =>
      all(
        `INSERT INTO records (key, seller, level, jurisdiction, face, currency, test_key, status, offered, advance, owed, paid, external, registered_at, last_event)
       VALUES (?, 'S', 3, 0, '1', 'INR', 1, 0, 1, '0', '0', '0', 0, '2026-12-17T00:00:00Z', '') RETURNING key`,
        key,
      );
    const stats = async (on = app) =>
      ((await (await on.request('/api/stats')).json()) as { invoices: number }).invoices;
    const list = async () =>
      ((await (await app.request('/api/records?offered=1')).json()) as { records: unknown[] }).records.length;
    await add('a');
    expect([await stats(), await list()]).toEqual([1, 1]);
    const first = scans.length;
    await add('b');
    expect([await stats(), await list()]).toEqual([1, 1]);
    expect(scans.length).toBe(first);
    // Another copy of the service, as on another server, reuses the stored totals.
    expect(await stats(createApp(() => ctx))).toBe(1);
    expect(scans.length).toBe(first);
    await ctx.db.batch([["INSERT INTO meta VALUES ('changed', '2') ON CONFLICT (k) DO UPDATE SET v = excluded.v"]]);
    // The list shows it at once. The totals read the whole table, so they wait two minutes.
    expect([await stats(), await list()]).toEqual([1, 2]);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now + 121_000);
    expect(await stats()).toBe(2);
    clock.mockRestore();
  });
  it('serves the last answers it gave when the database fails', async () => {
    const shelf = new Map<string, unknown>();
    const kept = {
      get: async (k: string) => shelf.get(k),
      put: async (k: string, body: unknown) => {
        shelf.set(k, body);
      },
    };
    const { app, ctx } = setup({ kept } as unknown as Partial<Context>);
    const stats = await (await app.request('/api/stats')).json();
    const list = await (await app.request('/api/records?offered=1')).json();
    await new Promise((done) => setTimeout(done, 0));
    ctx.db.all = async () => {
      throw new Error('D1_ERROR: daily read limit exceeded');
    };
    // A new copy of the service has nothing in memory, as after a restart.
    const again = createApp(() => ctx);
    const s = await again.request('/api/stats');
    expect([s.status, s.headers.get('x-kept')]).toEqual([200, 'stale']);
    expect(await s.json()).toEqual(stats);
    expect(await (await again.request('/api/records?offered=1')).json()).toEqual(list);
    expect((await again.request('/api/records?offered=1&limit=3')).status).toBe(500);
  });
  it('points out invoices that may stand for the same sale', async () => {
    const { app, ctx } = setup();
    const add = (key: string, face: string, level: number, buyer: string, issued: number) =>
      ctx.db.all(
        `INSERT INTO records (key, seller, level, jurisdiction, face, currency, test_key, status, offered, advance, owed, paid, external, registered_at, last_event, buyer_ref, issued)
       VALUES (?, 'S', ?, 0, ?, 'INR', 1, 0, 1, '0', '0', '0', 0, '2026-12-17T00:00:00Z', '', ?, ?) RETURNING key`,
        key.repeat(64),
        level,
        face,
        buyer,
        issued,
      );
    const noon = Date.parse('2026-12-10T06:30:00Z') / 1000;
    await add('a', '500', 3, 'B', noon);
    await add('b', '500', 3, 'B', noon + 3600);
    await add('c', '500', 1, 'X', noon + 900_000);
    await add('d', '500', 3, 'B', noon + 86_400); // the next day
    await add('e', '501', 3, 'B', noon);
    await add('f', '500', 3, 'C', noon); // another buyer
    const { similar } = (await (await app.request(`/api/records/${'a'.repeat(64)}`)).json()) as {
      similar: { key: string; why: string }[];
    };
    expect(similar.map((s) => [s.key[0], s.why]).sort()).toEqual([
      ['b', 'same_buyer_and_day'],
      ['c', 'other_proof'],
    ]);
  });
  it("keeps a seller's request for the buyer it names, until the buyer confirms that very debt", async () => {
    const { app, ctx, post } = setup();
    const claim = {
      buyer: someone,
      seller: REGISTRY,
      invoice_ref: 'ab'.repeat(32),
      face: '1000',
      currency: 'USD',
      due: 1_800_000_000,
    };
    expect((await post('/api/ack-requests', { ...claim, face: '-1' })).status).toBe(400);
    // The buyer's desk reads what is stored, and a list is not the text it looks like.
    for (const odd of [{ invoice_ref: [claim.invoice_ref] }, { currency: ['USD'] }, { face: ['1000'] }])
      expect((await post('/api/ack-requests', { ...claim, ...odd })).status).toBe(400);
    expect((await post('/api/ack-requests', claim)).status).toBe(200);
    const waiting = async () =>
      (
        (await (await app.request(`/api/ack-requests?buyer=${someone}`)).json()) as {
          requests: { seller: string; claim: typeof claim }[];
        }
      ).requests;
    expect(await waiting()).toMatchObject([{ seller: REGISTRY, claim: { face: '1000', currency: 'USD' } }]);

    // A second invoice may have the same seller, amount and date. Only its reference tells it from the first.
    const second = { ...claim, invoice_ref: 'cd'.repeat(32) };
    expect((await post('/api/ack-requests', second)).status).toBe(200);
    expect(await waiting()).toHaveLength(2);
    await ctx.db.all(
      `INSERT INTO records (key, seller, level, jurisdiction, face, currency, test_key, status, offered, advance, owed, paid, external, registered_at, last_event)
       VALUES (?, ?, 2, 0, '1000', 'USD', 0, 0, 0, '0', '0', '0', 0, '2026-12-17T00:00:00Z', '') RETURNING key`,
      toHex(ackKey(someone, fromHex(claim.invoice_ref))),
      REGISTRY,
    );
    expect((await waiting()).map((r) => r.claim.invoice_ref)).toEqual([second.invoice_ref]);
  });
});

describe('status', () => {
  const COVER = 'CA2RTGJ4OCILALUAE65CJXN7Y7BWLSAO4M2URZAIUSA5JVML4KFP25FG';
  it('reports the treasury and the pools from the contracts, and leaves out what it cannot read', async () => {
    const answers: { [fn: string]: bigint } = {
      balance: 4_000_0000000n,
      total_assets: 468_0000000n,
      reserved: 5_0000000n,
    };
    const read = async (func: xdr.HostFunction) => {
      const call = readCall(func)!;
      if (call.contract !== USDC && call.contract !== COVER) throw new Error('not deployed');
      return answers[call.fn];
    };
    const { app, ctx } = setup({ chain: { read } as unknown as Context['chain'] });
    (ctx.deployment as { cover?: string }).cover = COVER;
    await ctx.db.batch([["INSERT INTO faucet VALUES ('G1', ?, 'h')", new Date().toISOString()]]);
    const body = await (await app.request('/api/status')).json();
    expect(body).toMatchObject({
      treasury_usdc: '40000000000',
      gift_usdc: '250000000',
      gifts_today: 1,
      gifts_per_day: GIFTS_PER_DAY,
      cover_assets: '4680000000',
      cover_reserved: '50000000',
      vault_assets: null,
    });
  });
});
