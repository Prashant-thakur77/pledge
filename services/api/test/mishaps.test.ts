// Things that go wrong at the wrong moment, and people who help them along. Each test here once failed.
import { Keypair, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import { address, invoke } from '../src/chain.ts';
import type { Context } from '../src/context.ts';
import type { RpcEvent } from '../src/fold.ts';
import { sync } from '../src/indexer.ts';
import { sponsorRelay } from '../src/relay.ts';
import type { Rpc } from '../src/rpc.ts';
import { openSqlite } from '../src/sqlite.ts';
import { tidy } from '../src/tidy.ts';

const REGISTRY = 'CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ';
const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const BUYER = Keypair.random().publicKey(),
  SELLER = Keypair.random().publicKey();
const K1 = 'cd'.repeat(32),
  K2 = 'ab'.repeat(32);
const numbered = (n: number) => n.toString(16).padStart(64, '0');

const id = (ledger: number, n = 0) =>
  `${String(BigInt(ledger) << 32n).padStart(19, '0')}-${String(n).padStart(10, '0')}`;
const event = (ledger: number, type: string, topics: object[], value: { [k: string]: object }, n = 0): RpcEvent => ({
  id: id(ledger, n),
  ledger,
  ledgerClosedAt: new Date(1.8e12 + ledger * 5_000).toISOString().replace('.000Z', 'Z'),
  txHash: `tx${ledger}`,
  topicJson: [{ symbol: type }, ...topics] as never,
  valueJson: { map: Object.entries(value).map(([k, val]) => ({ key: { symbol: k }, val })) } as never,
});
const registered = (ledger: number, key: string, n = 0, more = {}) =>
  event(
    ledger,
    'registered',
    [{ bytes: key }, { address: 'SELLER' }],
    {
      level: { u32: 3 },
      jurisdiction: { u32: 0 },
      face: { i128: '89762' },
      currency: { symbol: 'INR' },
      test_key: { bool: true },
      ...more,
    },
    n,
  );
const pledged = (ledger: number, key: string, { external = false, advance = '800' } = {}) =>
  event(ledger, 'pledged', [{ bytes: key }, { address: 'FACTOR' }], {
    advance: { i128: advance },
    owed: { i128: '1000' },
    token: { address: USDC },
    external: { bool: external },
  });

type Details = (keys: string[]) => Promise<Map<string, object>>;
const details =
  (due = '2', buyer = (_: string) => 'ff'): Details =>
  async (keys) =>
    new Map(keys.map((key) => [key, { key, buyer_ref: buyer(key), issued: '1700000000', due }]));
const ledgerOf = (history: RpcEvent[], latest: number, records = details()): Rpc =>
  ({
    health: async () => ({ latestLedger: latest, oldestLedger: 1 }),
    records: (_: string, keys: string[]) => records(keys),
    events: async (_: string, from: { cursor?: string }) => ({
      events: history.filter((e) => e.ledger <= latest && e.id > (from.cursor ?? '')).slice(0, 100),
      cursor: `${String((BigInt(latest + 1) << 32n) - 1n).padStart(19, '0')}-4294967295`,
      latestLedger: latest,
      oldestLedger: 1,
    }),
  }) as unknown as Rpc;

const make = (ctx: object) =>
  createApp(
    () =>
      ({
        deployment: { registry: REGISTRY, ledger: 5, id_salt: 'aa'.repeat(32), tokens: { USDC, EURC: USDC } },
        allow: async () => true,
        rpc: ledgerOf([], 14),
        ...ctx,
      }) as unknown as Context,
  );
type App = ReturnType<typeof make>;
// The answers have many shapes, and each test names the part it looks at.
type Answer = any;
const get = async (app: App, path: string): Promise<Answer> => (await app.request(path)).json();
const post = async (app: App, path: string, body: object): Promise<{ status: number; body: Answer }> => {
  const r = await app.request(path, { method: 'POST', body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the index', () => {
  it('reads the details of an invoice again when the network failed the first time', async () => {
    const db = openSqlite();
    let failing = true;
    const rpc = ledgerOf([registered(11, K1)], 14, async (keys) => {
      if (failing) throw new Error('RPC getLedgerEntries: HTTP 503');
      return details()(keys);
    });
    await expect(sync(db, rpc, 'C', 5)).rejects.toThrow('503');
    failing = false;
    await sync(db, rpc, 'C', 5);
    expect((await get(make({ db, rpc }), '/api/records?buyer=x&buyer_ref=ff')).records).toHaveLength(1);
  });

  it('keeps a due date that no calendar has within what a browser can show', async () => {
    const db = openSqlite();
    await sync(db, ledgerOf([registered(11, K1)], 14, details('18446744073709551615')), 'C', 5);
    const [record] = (await get(make({ db }), '/api/records')).records;
    expect(new Date(record.due * 1000).getTime()).toBeGreaterThan(0);
  });

  it('drops what it could not store once another copy of the service has stored more', async () => {
    const db = openSqlite();
    await sync(db, ledgerOf([], 10), 'C', 5);
    const history = [registered(11, K1), pledged(13, K1)];
    let full = true;
    const flaky = {
      ...db,
      batch: async (s: Parameters<typeof db.batch>[0]) => {
        if (full) throw new Error('D1_ERROR: overloaded');
        return db.batch(s);
      },
    };
    const one = make({ db: flaky, rpc: ledgerOf(history, 12) });
    await db.batch([["UPDATE meta SET v = '0' WHERE k = 'synced_at'"]]);
    expect((await get(one, `/api/records/${K1}`)).record.status).toBe(0);
    full = false;
    await new Promise((done) => setTimeout(done, 5));
    await sync(db, ledgerOf(history, 14), 'C', 5);
    expect((await get(one, `/api/records/${K1}`)).record.status).toBe(1);
  });

  it('never takes back the mark that its answers are out of date', async () => {
    const db = openSqlite();
    const history = [registered(11, K1)];
    const mark = async () => (await db.all<{ v: string }>("SELECT v FROM meta WHERE k = 'changed'"))[0]!.v;
    const slow = ledgerOf(history, 14);
    const read = slow.events.bind(slow);
    let go!: () => void;
    const gate = new Promise<void>((done) => {
      go = done;
    });
    slow.events = async (...a: Parameters<Rpc['events']>) => {
      const page = await read(...a);
      await gate;
      return page;
    };
    const late = sync(db, slow, 'C', 5);
    await sync(db, ledgerOf(history, 14), 'C', 5);
    const before = await mark();
    go();
    await late;
    expect((await mark()) >= before).toBe(true);
  });

  it('pages through invoices of the same second without skipping one', async () => {
    const db = openSqlite();
    const keys = [0, 1, 2, 3, 4].map(numbered);
    await sync(
      db,
      ledgerOf(
        [
          registered(11, keys[0]!),
          registered(12, keys[1]!, 0),
          registered(12, keys[2]!, 1),
          registered(12, keys[3]!, 2),
          registered(13, keys[4]!),
        ],
        14,
      ),
      'C',
      5,
    );
    const app = make({ db });
    const seen: string[] = [];
    for (let before = ''; seen.length < 9;) {
      const { records } = await get(app, `/api/records?limit=2${before && `&before=${encodeURIComponent(before)}`}`);
      if (!records.length) break;
      seen.push(...records.map((r: { key: string }) => r.key));
      const last = records.at(-1);
      before = `${last.registered_at},${last.key}`;
    }
    expect(seen).toEqual([...keys].reverse());
  });
});

describe('what the numbers say', () => {
  it('counts only advances that the register paid itself, not those a financier states', async () => {
    const db = openSqlite();
    await sync(
      db,
      ledgerOf(
        [
          registered(11, K1),
          pledged(12, K1, { external: true, advance: '80000000000000000' }),
          registered(13, K2),
          pledged(14, K2, { advance: '30' }),
        ],
        20,
      ),
      'C',
      5,
    );
    expect((await get(make({ db }), '/api/stats')).advanced).toEqual({ [USDC]: '30' });
  });
});

describe('people who mean harm', () => {
  it.each([5, 60])('%i worthless twins do not hide the one that was sold', async (n) => {
    const db = openSqlite();
    const sold = 'ee'.repeat(32),
      asked = 'dd'.repeat(32);
    const decoys = Array.from({ length: n }, (_, i) => registered(20 + i, numbered(i + 1), 0, { level: { u32: 0 } }));
    const rpc = ledgerOf(
      [...decoys, registered(200, sold), pledged(201, sold), registered(202, asked)],
      900,
      details('2', (key) => ([sold, asked].includes(key) ? 'ff' : key)),
    );
    await sync(db, rpc, 'C', 5);
    const { similar } = await get(make({ db, rpc }), `/api/records/${asked}`);
    expect(similar[0]).toMatchObject({ key: sold, status: 1, why: 'same_buyer_and_day' });
  });

  it('a link request with a number in place of the hash ends there', async () => {
    const app = make({
      db: openSqlite(),
      demo: { binder: Keypair.random() },
      relay: async () => ({ success: false, why: 'down', error: 'offline' }),
    });
    const size = nativeToScVal(50_000_000, { type: 'u32' });
    const func = invoke(REGISTRY, 'bind', address(BUYER), nativeToScVal(0, { type: 'u32' }), size).toXdr('base64');
    const start = performance.now();
    const { status, body } = await post(app, '/api/demo/bind', { func, auth: [], identifier: '00AAAAA0000A1ZT' });
    expect([status, body.error]).toEqual([422, 'This is not a link request.']);
    expect(performance.now() - start).toBeLessThan(200);
  });

  const request = { buyer: BUYER, seller: SELLER, invoice_ref: K1, face: '100', currency: 'USD', due: 1_800_000_000 };

  it.each([9_000_000_000_000_000, 4_102_444_800, 0, -5])('a buyer is not asked about a debt due at %i', async (due) => {
    expect((await post(make({ db: openSqlite() }), '/api/ack-requests', { ...request, due })).status).toBe(400);
  });

  it("many made-up requests do not push a real one out of the buyer's list", async () => {
    const app = make({ db: openSqlite() });
    const from = (ip: string, body: object) =>
      app.request('/api/ack-requests', {
        method: 'POST',
        headers: { 'cf-connecting-ip': ip },
        body: JSON.stringify(body),
      });
    expect((await from('192.0.2.1', request)).status).toBe(200);
    await new Promise((done) => setTimeout(done, 5));
    const answers = [];
    for (let i = 0; i < 120; i++)
      answers.push(
        (await from('192.0.2.2', { ...request, seller: Keypair.random().publicKey(), invoice_ref: numbered(i) }))
          .status,
      );
    expect(new Set(answers)).toEqual(new Set([200, 429]));
    const { requests } = await get(app, `/api/ack-requests?buyer=${BUYER}`);
    expect(requests.some((r: { seller: string }) => r.seller === SELLER)).toBe(true);
  });
});

describe('a slow or silent network', () => {
  it('pays a gift once when its confirmation is late', async () => {
    const sponsor = Keypair.random();
    let sent = 0;
    const chain = {
      server: {
        getAccount: async () => undefined,
        prepareTransaction: async (t: unknown) => t,
        sendTransaction: async () => ({ status: 'PENDING', hash: `tx${++sent}` }),
        pollTransaction: async () => ({ status: 'NOT_FOUND' }),
      },
      build: () => ({ operations: [], sign: () => undefined }),
      signed: async (func: unknown) => ({ func, auth: [] }),
    };
    const app = make({
      db: openSqlite(),
      chain,
      relay: sponsorRelay(chain as never, sponsor),
      demo: { treasury: Keypair.random() },
    });
    const first = await post(app, '/api/demo/fund', { account: BUYER });
    expect(first.body).toMatchObject({ success: true, status: 'on its way' });
    await post(app, '/api/demo/fund', { account: BUYER });
    expect(sent).toBe(1);
  });

  it('is not mistaken for an account that does not exist, or for a note that is not ours', async () => {
    const chain = {
      server: {
        getContractData: async () => {
          throw new Error('HTTP 503');
        },
      },
      read: async () => 0n,
    };
    const app = make({
      db: openSqlite(),
      chain,
      demo: { treasury: Keypair.random() },
      relay: async () => ({ success: true, hash: 'x', status: 'SUCCESS' }),
      deployment: {
        registry: REGISTRY,
        tokens: { USDC },
        smart_account: { wasm_hash: 'aa'.repeat(32) },
        notes: REGISTRY,
        note_wasm_hash: 'bb'.repeat(32),
      },
    });
    expect((await post(app, '/api/demo/fund', { account: REGISTRY })).status).toBe(503);
    const func = invoke(
      'CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75',
      'redeem',
      nativeToScVal(1n, { type: 'i128' }),
    );
    const auth = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: (address(BUYER) as xdr.ScVal & { address: xdr.ScAddress }).address,
          nonce: 1n,
          signatureExpirationLedger: 1,
          signature: xdr.ScVal.scvVoid(),
        }),
      ),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
          (func as xdr.HostFunction & { invokeContract: xdr.InvokeContractArgs }).invokeContract,
        ),
        subInvocations: [],
      }),
    });
    expect((await post(app, '/api/relay', { func: func.toXdr('base64'), auth: [auth.toXdr('base64')] })).status).toBe(
      503,
    );
  });

  it('the hourly clean-up comes round to every invoice when it runs only every second hour', async () => {
    const db = openSqlite();
    const keys = Array.from({ length: 12 }, (_, i) => numbered(i + 1));
    await sync(
      db,
      ledgerOf(
        keys.flatMap((k, i) => [registered(10 + i, k), pledged(30 + i, k)]),
        60,
      ),
      'C',
      5,
    );
    await db.batch([['UPDATE records SET status = 3, owner = ?', USDC]]);
    const asked = new Set<string>();
    const chain = {
      read: async (f: xdr.HostFunction & { invokeContract: xdr.InvokeContractArgs }) => {
        const { functionName, args } = f.invokeContract;
        if (String(functionName) === 'positions') return [];
        asked.add(Buffer.from((args[0] as xdr.ScVal & { bytes: { value: Uint8Array } }).bytes.value).toString('hex'));
        return { owed: 5n };
      },
    };
    for (let hour = 500_000; hour < 500_016; hour += 2)
      await tidy(
        db,
        chain as never,
        async () => ({ success: true, hash: 'h', status: 's' }),
        { vault: USDC },
        { now: hour * 3_600 },
      );
    expect(asked.size).toBe(12);
  });
});
