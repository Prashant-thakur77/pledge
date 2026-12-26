// What a visitor could do to wear the service down, and that it no longer works.
import { describe, expect, it } from 'vitest';
import { Account, Keypair, SorobanDataBuilder, StrKey, xdr } from '@stellar/stellar-sdk';
import { randomBytes } from 'node:crypto';
import deployment from '../../../deployments/testnet.json' with { type: 'json' };
import { createApp } from '../src/app.ts';
import { Chain, address, i128, invoke, readCall } from '../src/chain.ts';
import type { Context } from '../src/context.ts';
import type { Db, Statement } from '../src/db.ts';
import { GIFT, GIFTS_PER_DAY, GIFTS_PER_VISITOR, KEEP_BACK, OFFERS_PER_VISITOR } from '../src/demo.ts';
import { network } from '../src/http.ts';
import { markLoadTests } from '../src/indexer.ts';
import { sponsorRelay } from '../src/relay.ts';
import { REFUSALS_PER_DAY } from '../src/routes/notices.ts';
import { openSqlite } from '../src/sqlite.ts';
import { signedBy } from './signed.ts';

const {
  tokens: { USDC },
  registry,
  load_test_sellers: load,
} = deployment;
const treasury = Keypair.random();
const sent = async () => ({ success: true as const, hash: 'h', status: 'confirmed' });
const context = (change: object) =>
  ({
    deployment,
    rpcUrl: '',
    friendbot: '',
    db: openSqlite(),
    allow: async () => true,
    relay: sent,
    rpc: {
      health: async () => {
        throw new Error('offline');
      },
    },
    demo: { treasury, binder: treasury, seller: treasury, invoiceKey: '' },
    ...change,
  }) as unknown as Context;
/** One service with one database. */
const serve = (ctx: Context) => createApp(() => ctx);
const post = (app: ReturnType<typeof createApp>, path: string, body: unknown, from?: string) =>
  app.request(path, {
    method: 'POST',
    body: JSON.stringify(body),
    ...(from && { headers: { 'cf-connecting-ip': from } }),
  });

/** Counts the invoice rows that the queries of `db` had to look at. */
function counting(db: Db) {
  const plans: string[] = [];
  return {
    plans,
    db: {
      ...db,
      all: async (sql: string, ...args: never[]) => {
        if (/FROM records/.test(sql))
          plans.push(...(await db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, ...args)).map((r) => r.detail));
        return db.all(sql, ...args);
      },
    } as Db,
  };
}
const invoices = (n: number, seller: (i: number) => string): Statement[] =>
  Array.from({ length: n }, (_, i) => [
    `INSERT INTO records (key, seller, level, jurisdiction, face, currency, test_key, status, offered, owner, token, advance, owed, paid,
    external, registered_at, last_event, due) VALUES (?, ?, 3, 0, '1', 'INR', 1, 3, 0, 'F', 'U', '8', '10', '10', 0, ?, '1', 1)`,
    i.toString(16).padStart(64, '0'),
    seller(i),
    String(i).padStart(8, '0'),
  ]);

describe('the list of invoices', () => {
  const app = async () => {
    const plain = openSqlite();
    await plain.batch(invoices(500, (i) => (i < 480 ? load[i % load.length]! : `S${i}`)));
    await plain.batch([["INSERT INTO meta VALUES ('synced_at', ?)", String(Date.now() + 1e9)]]);
    await markLoadTests(plain, load);
    const { db, plans } = counting(plain);
    return { app: serve(context({ db })), plans };
  };

  it('is not read again for an address that only looks new', async () => {
    const { app: a, plans } = await app();
    await a.request('/api/records?visitors=1&limit=100');
    const once = plans.length;
    for (const more of ['&x=1', '&x=2', '&limit=7', '&%20=', '&status', '&before=']) {
      expect((await a.request(`/api/records?visitors=1&limit=100${more}`)).status).toBe(200);
    }
    expect((await a.request('/api/records?limit=100.4&visitors=yes')).status).toBe(200);
    expect(plans).toHaveLength(once);
  });

  it('finds the invoices of visitors without reading the load tests', async () => {
    const { app: a, plans } = await app();
    for (const path of [
      'visitors=1',
      'visitors=1&status=3',
      'visitors=1&offered=1',
      'seller=S481',
      'owner=F',
      'status=3',
      'offered=1',
    ]) {
      plans.length = 0;
      await a.request(`/api/records?${path}&limit=100`);
      expect(plans.join(), path).toMatch(/SEARCH records|records_offered/);
      // Only the invoices of one and the same second may need sorting.
      expect(plans.join(), path).not.toMatch(/SCAN records USING INDEX records_by_age|TEMP B-TREE FOR (?!LAST TERM)/);
      if (path.startsWith('visitors')) expect(plans.join(), path).toMatch(/load=\?/);
    }
    const { records } = (await (await a.request('/api/records?visitors=1&limit=100')).json()) as {
      records: { seller: string }[];
    };
    expect(records).toHaveLength(20);
    expect(records.some((r) => load.includes(r.seller))).toBe(false);
  });

  it('reads the invoices of one account once, whatever states are asked for', async () => {
    const { app: a, plans } = await app();
    for (const path of ['owner=F', 'seller=S481', 'buyer=B', 'seller=S481&owner=F', 'visitors=1&owner=F']) {
      plans.length = 0;
      await a.request(`/api/records?${path}&status=0,1,2,3,4,5,6&before=2026-12-24T10:00:00Z&limit=100`);
      expect(
        plans.filter((p) => /SEARCH|SCAN/.test(p) && p.includes('records')),
        path,
      ).toHaveLength(1);
      expect(plans.join(), path).not.toMatch(/records_by_status|records_by_age|SCAN records/);
    }
    const { records } = (await (await a.request('/api/records?seller=S481&status=3,4')).json()) as {
      records: object[];
    };
    expect(records).toHaveLength(1);
  });

  it('takes only a time to list from', async () => {
    const { app: a } = await app();
    expect((await a.request('/api/records?before=1')).status).toBe(400);
    expect((await a.request('/api/records?before=2026-12-24T10:00:00Z')).status).toBe(200);
  });
});

describe('gifts of test money', () => {
  const chain = (balance = 0n, held = 20_000_0000000n) => ({
    signed: async (func: unknown) => ({ func, auth: [] }),
    read: async (func: xdr.HostFunction) =>
      JSON.stringify(readCall(func)!.args[0]) === JSON.stringify(address(treasury.publicKey())) ? held : balance,
    server: {
      getContractData: async (id: string) => {
        if (id !== passkey) throw { code: 404, message: 'Contract data not found' }; // As the network's library does.
        return {
          val: {
            type: 'contractData',
            contractData: {
              val: {
                type: 'scvContractInstance',
                instance: {
                  executable: {
                    type: 'contractExecutableWasm',
                    wasmHash: { value: Buffer.from(deployment.smart_account.wasm_hash, 'hex') },
                  },
                },
              },
            },
          },
        };
      },
    },
  });
  const passkey = StrKey.encodeContract(randomBytes(32));
  const anyone = () => Keypair.random().publicKey();

  it('go to accounts that exist, and not to a contract address nobody made', async () => {
    const app = serve(context({ chain: chain() }));
    expect((await post(app, '/api/demo/fund', { account: StrKey.encodeContract(randomBytes(32)) })).status).toBe(422);
    expect((await post(app, '/api/demo/fund', { account: passkey })).status).toBe(200);
  }, 15_000);

  it('are limited for each visitor, so one of them cannot take the day away from everyone', async () => {
    const app = serve(context({ chain: chain() }));
    for (let i = 0; i < GIFTS_PER_VISITOR; i++) {
      // The same house, whatever address inside it.
      expect(
        (await post(app, '/api/demo/fund', { account: anyone() }, `2001:db8:1:2:${i.toString(16)}::1`)).status,
      ).toBe(200);
    }
    expect((await post(app, '/api/demo/fund', { account: anyone() }, '2001:db8:1:2::9')).status).toBe(422);
    expect((await post(app, '/api/demo/fund', { account: anyone() }, '2001:db8:1:3::9')).status).toBe(200);
  });

  it('have no limit for one visitor on a machine of their own, where all the browser tests share one address', async () => {
    const app = serve(context({ chain: chain() }));
    const answers = await Promise.all(
      Array.from({ length: GIFTS_PER_VISITOR + 5 }, () => post(app, '/api/demo/fund', { account: anyone() })),
    );
    expect(answers.map((r) => r.status)).toEqual(Array(GIFTS_PER_VISITOR + 5).fill(200));
  });

  it('keep to their limits when many requests come at the same moment', async () => {
    const plain = openSqlite();
    // A real database answers after a while, and other requests get in between.
    const slow = {
      all: async (...a: Parameters<Db['all']>) => {
        await new Promise((done) => setTimeout(done, 2));
        return plain.all(...a);
      },
      batch: async (s: Statement[]) => {
        await new Promise((done) => setTimeout(done, 2));
        return plain.batch(s);
      },
    } as Db;
    let gifts = 0;
    const app = serve(
      context({
        db: slow,
        chain: chain(),
        relay: async () => {
          gifts++;
          return sent();
        },
      }),
    );
    const ask = (n: number, account: () => string, from: (i: number) => string) =>
      Promise.all(
        Array.from({ length: n }, (_, i) => post(app, '/api/demo/fund', { account: account() }, from(i))).map(
          async (r) => (await (await r).json()) as { error?: string },
        ),
      );
    const one = anyone();
    const answers = await ask(
      15,
      () => one,
      () => '1.2.3.4',
    );
    expect(gifts).toBe(1);
    expect(
      answers.filter((a) => a.error === 'Each account gets test money once. Use another account to go on.'),
    ).toHaveLength(14);
    await ask(GIFTS_PER_VISITOR + 20, anyone, () => '1.2.3.4');
    expect(gifts).toBe(GIFTS_PER_VISITOR);
    // Accounts that were turned away can ask again from elsewhere, and the day has one end for everybody.
    await ask(GIFTS_PER_DAY + 20, anyone, (i) => `10.0.${i >> 5}.1`);
    expect(gifts).toBe(GIFTS_PER_DAY);
    expect(await plain.all('SELECT * FROM faucet')).toHaveLength(GIFTS_PER_DAY);
  }, 20_000);

  it('do not count when the transfer failed', async () => {
    const db = openSqlite();
    const app = serve(
      context({ db, chain: chain(), relay: async () => ({ success: false, why: 'down', error: 'busy' }) }),
    );
    for (let i = 0; i < GIFTS_PER_VISITOR + 5; i++)
      expect(await (await post(app, '/api/demo/fund', { account: anyone() }, '1.2.3.4')).json()).toMatchObject({
        error: 'busy',
      });
    expect(await db.all('SELECT * FROM faucet')).toHaveLength(0);
  });

  it.each([
    [
      'takes no more writes',
      (db: Db) => {
        const full = () => {
          throw new Error('D1_ERROR: exceeded daily write limit');
        };
        return {
          all: async (sql: string, ...args: never[]) =>
            /^\s*(INSERT|UPDATE|DELETE)/.test(sql) ? full() : db.all(sql, ...args),
          batch: async () => full(),
        } as Db;
      },
    ],
    [
      'is out altogether',
      () => ({
        all: async () => {
          throw new Error('D1_ERROR');
        },
        batch: async () => {
          throw new Error('D1_ERROR');
        },
      }),
    ],
  ])('go on while the database %s, but never empty the treasury', async (_, broken) => {
    let held = KEEP_BACK + 3n * GIFT;
    const app = serve(
      context({
        db: broken(openSqlite()),
        chain: {
          ...chain(),
          read: async (f: xdr.HostFunction) =>
            JSON.stringify(readCall(f)!.args[0]) === JSON.stringify(address(treasury.publicKey())) ? held : 0n,
        },
        relay: async () => {
          held -= GIFT;
          return sent();
        },
      }),
    );
    const error = console.error;
    console.error = () => {};
    let given = 0;
    for (let i = 0; i < 20; i++)
      given += Number((await post(app, '/api/demo/fund', { account: anyone() })).status === 200);
    console.error = error;
    expect(given).toBe(3);
  });
});

it('makes a limited number of demo offers for each visitor', async () => {
  const app = serve(
    context({ deployment: { ...deployment, showcase: { ...deployment.showcase, seller_gstin: undefined } } }),
  );
  const offer = async (from: string) =>
    ((await (await post(app, '/api/demo/offer', {}, from)).json()) as { error: string }).error;
  const answers = await Promise.all(Array.from({ length: OFFERS_PER_VISITOR + 5 }, () => offer('1.2.3.4')));
  expect(answers.filter((a) => /network address/.test(a))).toHaveLength(5);
  expect(await offer('1.2.3.5')).toBe('The demo seller is not available.');
});

describe('the relay', () => {
  it('never signs for its own money, also when a call names nobody', async () => {
    const sponsor = Keypair.random();
    const chain = new Chain('http://localhost:1', deployment.passphrase);
    const func = invoke(
      deployment.vault,
      'settle',
      address(sponsor.publicKey()),
      address(Keypair.random().publicKey()),
      i128(GIFT),
    );
    let sends = 0;
    Object.assign(chain.server, {
      getAccount: async () => new Account(sponsor.publicKey(), '1'),
      // What the network answers when the payer is the transaction's own source.
      simulateTransaction: async () => ({
        _parsed: true,
        id: '1',
        latestLedger: 1,
        events: [],
        minResourceFee: '1000',
        transactionData: new SorobanDataBuilder(),
        result: {
          retval: xdr.ScVal.scvVoid(),
          auth: [
            new xdr.SorobanAuthorizationEntry({
              credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
              rootInvocation: new xdr.SorobanAuthorizedInvocation({
                function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
                  (func as unknown as { invokeContract: xdr.InvokeContractArgs }).invokeContract,
                ),
                subInvocations: [],
              }),
            }),
          ],
        },
      }),
      sendTransaction: async () => {
        sends++;
        return { status: 'PENDING', hash: 'h' };
      },
      pollTransaction: async () => ({ status: 'SUCCESS' }),
    });
    expect(await sponsorRelay(chain, sponsor)({ func, auth: [] })).toMatchObject({ success: false });
    expect(sends).toBe(0);
  });

  it('does not take a call that moves money without a signature', async () => {
    const app = serve(context({}));
    for (const [contract, fn] of [
      [USDC, 'transfer'],
      [registry, 'pay'],
      [deployment.vault, 'deposit'],
      [deployment.cover, 'buy'],
    ] as const) {
      const r = await post(app, '/api/relay', { func: invoke(contract, fn).toXdr('base64'), auth: [] });
      expect(r.status, fn).toBe(403);
    }
    for (const [contract, fn] of [
      [deployment.vault, 'finance'],
      [deployment.vault, 'settle'],
      [deployment.cover, 'end'],
    ] as const) {
      expect((await post(app, '/api/relay', { func: invoke(contract, fn).toXdr('base64'), auth: [] })).status, fn).toBe(
        200,
      );
    }
  });

  it('pays for a note only if our factory made it', async () => {
    const [ours, copy] = [StrKey.encodeContract(randomBytes(32)), StrKey.encodeContract(randomBytes(32))];
    const app = serve(
      context({
        chain: {
          server: {
            getContractData: async () => ({
              val: {
                type: 'contractData',
                contractData: {
                  val: {
                    type: 'scvContractInstance',
                    instance: {
                      executable: {
                        type: 'contractExecutableWasm',
                        wasmHash: { value: Buffer.from(deployment.note_wasm_hash, 'hex') },
                      },
                    },
                  },
                },
              },
            }),
          },
          read: async (f: xdr.HostFunction) => (readCall(f)!.fn === 'invoice' ? new Uint8Array(32) : ours),
        },
      }),
    );
    const redeem = async (
      note: string,
      auth = [signedBy(treasury.publicKey(), invoke(note, 'redeem')).toXdr('base64')],
    ) => (await post(app, '/api/relay', { func: invoke(note, 'redeem').toXdr('base64'), auth })).status;
    expect(await redeem(ours)).toBe(200);
    expect(await redeem(copy)).toBe(403);
    expect(await redeem(ours, [])).toBe(403);
    // The rules for signatures hold here too: none in the name of the relay's own account, and not too many.
    const signed = signedBy(treasury.publicKey(), invoke(ours, 'redeem'));
    const nameless = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: signed.rootInvocation,
    });
    expect(await redeem(ours, [nameless.toXdr('base64')])).toBe(403);
    expect(await redeem(ours, Array(5).fill(signed.toXdr('base64')))).toBe(403);
  });
});

describe('the public count of refusals', () => {
  const refusing = () => {
    const db = openSqlite();
    const app = serve(context({ db, chain: { refusal: async () => 2 } }));
    return {
      db,
      count: async () => (await db.all<{ n: number }>('SELECT count(*) AS n FROM blocked'))[0]!.n,
      report: async (key: Buffer, amount: number) => {
        const func = invoke(
          registry,
          'pledge',
          address(Keypair.random().publicKey()),
          xdr.ScVal.scvBytes(key),
          i128(BigInt(amount)),
        );
        const answer = await post(app, '/api/blocked', { func: func.toXdr('base64') });
        expect(answer.status).toBe(200);
        expect(await answer.json()).toMatchObject({ blocked: true, name: 'AlreadyPledged' });
      },
    };
  };
  it('does not grow with calls made up about one invoice', async () => {
    const { report, count, db } = refusing();
    await db.batch(invoices(1, () => 'S'));
    for (let i = 1; i <= 50; i++) await report(Buffer.alloc(32), i);
    // One a minute, and the test may cross into the next minute.
    expect([1, 2]).toContain(await count());
  });
  it('does not take calls about invoices that do not exist', async () => {
    const { report, count } = refusing();
    for (let i = 1; i <= 50; i++) await report(randomBytes(32), i);
    expect(await count()).toBe(0);
  });
  it('takes a call about no invoice only if visitors make such calls, and keeps room for the others', async () => {
    const { db, report, count } = refusing();
    const app = serve(context({ db, chain: { refusal: async () => 2 } }));
    const about = (fn: string) =>
      post(app, '/api/blocked', { func: invoke(registry, fn, address(treasury.publicKey())).toXdr('base64') });
    for (const fn of ['propose', 'execute', 'bump', 'x']) expect((await about(fn)).status).toBe(200);
    expect(await count()).toBe(0);
    await about('register');
    expect(await count()).toBe(1);
    await db.batch(invoices(1, () => 'S'));
    await db.batch(
      Array.from({ length: REFUSALS_PER_DAY / 2 }, (_, i): Statement => [
        'INSERT INTO blocked VALUES (?, ?, ?, 2, NULL)',
        String(i),
        new Date().toISOString(),
        'register',
      ]),
    );
    await about('bind');
    expect(await count()).toBe(REFUSALS_PER_DAY / 2 + 1);
    await report(Buffer.alloc(32), 1);
    expect(await count()).toBe(REFUSALS_PER_DAY / 2 + 2);
  });
  it('ends for the day at some point', async () => {
    const { report, count, db } = refusing();
    await db.batch(invoices(1, () => 'S'));
    await db.batch(
      Array.from({ length: REFUSALS_PER_DAY }, (_, i): Statement => [
        'INSERT INTO blocked VALUES (?, ?, ?, 2, NULL)',
        String(i),
        new Date().toISOString(),
        'pledge',
      ]),
    );
    await report(Buffer.alloc(32), 1);
    expect(await count()).toBe(REFUSALS_PER_DAY);
  });
});

it('limits the paid check too', async () => {
  const app = serve(
    context({ allow: async () => false, paid: { handle: async () => new Response('', { status: 402 }) } }),
  );
  expect((await app.request(`/v1/check/${'a'.repeat(64)}`)).status).toBe(429);
});

it.each([
  ['203.0.113.7', '203.0.113.7'],
  ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2'],
  ['2001:DB8::1', '2001:db8:0:0'],
  ['2001:0db8:0001::', '2001:db8:1:0'],
  ['::1', '0:0:0:0'],
  ['::ffff:203.0.113.7', '203.0.113.7'],
])('counts %s as the visitor %s', (ip, visitor) => expect(network(ip)).toBe(visitor));
