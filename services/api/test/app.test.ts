import { Keypair, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { Jurisdiction, Status, ackKey, fromHex, identifierHash, parseChave, parseIndiaQr, toHex } from '@pledge/sdk';
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import { NoAnswer, address, invoke, readCall } from '../src/chain.ts';
import type { Context, Deployment } from '../src/context.ts';
import { GIFTS_PER_DAY, demoInvoice, isMadeUp, testCnpj } from '../src/demo.ts';
import { markLoadTests } from '../src/indexer.ts';
import {
  type Relay,
  type RelayResult,
  channelsRelay,
  inTurn,
  refusedBy,
  sponsorRelay,
  withBackup,
} from '../src/relay.ts';
import { openSqlite } from '../src/sqlite.ts';
import { signedBy } from './signed.ts';

const REGISTRY = 'CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ';
const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const OTHER = 'CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ';
const salt = 'aa'.repeat(32);
const someone = Keypair.random().publicKey();
const invoiceKey = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
}).privateKey;

function setup(change: Partial<Context> = {}) {
  const sent: unknown[] = [];
  const ctx = {
    deployment: { network: 'test', registry: REGISTRY, tokens: { USDC, EURC: OTHER }, id_salt: salt, ledger: 1 },
    db: openSqlite(),
    rpc: {
      health: async () => {
        throw new Error('offline');
      },
    },
    chain: { refusal: async () => 2, signed: async (func: unknown) => ({ func, auth: [] }) },
    relay: async (call: unknown) => {
      sent.push(call);
      return { success: true, hash: 'h', status: 'confirmed' };
    },
    demo: { binder: Keypair.random(), treasury: Keypair.random(), seller: Keypair.random(), invoiceKey },
    allow: async () => true,
    ...change,
  } as unknown as Context;
  const app = createApp(() => ctx);
  const post = async (path: string, body: object) => {
    const r = await app.request(path, { method: 'POST', body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as { [k: string]: unknown } };
  };
  return { app, ctx, post, sent };
}
const b64 = (func: xdr.HostFunction) => func.toXdr('base64');
const u32 = (n: number) => nativeToScVal(n, { type: 'u32' });

describe('relay', () => {
  const policy = { registry: REGISTRY, tokens: [USDC], accountWasm: 'ff'.repeat(32) };
  it('pays only for the registry, its tokens and passkey accounts', () => {
    const check = (contract: string, fn: string) =>
      refusedBy(policy, { func: invoke(contract, fn), auth: [signedBy(someone, invoke(contract, fn))] });
    expect(check(REGISTRY, 'pledge')).toBeUndefined();
    // For a financier who pays the seller by bank.
    expect(check(REGISTRY, 'lock')).toBeUndefined();
    expect(check(USDC, 'transfer')).toBeUndefined();
    expect(check(REGISTRY, 'propose')).toBeDefined();
    // Needs no signature and always succeeds, so anyone could repeat it at the relay's cost.
    expect(check(REGISTRY, 'bump')).toBeDefined();
    expect(check(USDC, 'approve')).toBeDefined();
    expect(check(OTHER, 'pledge')).toBeDefined();
    const upload = xdr.HostFunction.hostFunctionTypeUploadContractWasm(Buffer.from('00', 'hex'));
    expect(refusedBy(policy, { func: upload, auth: [] })).toBeDefined();
  });
  it('pays from its own key when the outside relayer is down, but never retries a refusal', async () => {
    const tried: string[] = [];
    const answer =
      (name: string, result: RelayResult): Relay =>
      async () => {
        tried.push(name);
        return result;
      };
    const call = { func: invoke(REGISTRY, 'pledge'), auth: [] };
    const ok: RelayResult = { success: true, hash: 'b', status: 'confirmed' };
    const down = withBackup(
      answer('channels', { success: false, why: 'down', error: 'relayer answered 502' }),
      answer('own', ok),
    );
    expect(await down(call)).toEqual(ok);
    const refused = withBackup(
      answer('channels', { success: false, why: 'refused', error: 'Another financier', code: 3 }),
      answer('own', ok),
    );
    expect(await refused(call)).toMatchObject({ success: false, code: 3 });
    expect(tried).toEqual(['channels', 'own', 'channels']);
  });
  it('lets the next call go when one never ends, and runs live ones in order', async () => {
    vi.useFakeTimers();
    try {
      const log: string[] = [];
      const run = inTurn(async (name: string) => {
        log.push(`${name} starts`);
        // Work of a request that is gone: it neither ends nor fails.
        if (name === 'dead') await new Promise(() => undefined);
        if (name === 'fails') throw new Error('no');
        await new Promise((done) => setTimeout(done, 5_000));
        log.push(`${name} ends`);
        return name;
      }, 60_000);
      const calls = ['a', 'dead', 'fails', 'b'].map((name) => run(name).catch((e: Error) => e.message));
      await vi.advanceTimersByTimeAsync(5_100);
      expect(log).toEqual(['a starts', 'a ends', 'dead starts']);
      await vi.advanceTimersByTimeAsync(58_000);
      expect(log).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(log.slice(3)).toEqual(['fails starts', 'b starts', 'b ends']);
      expect(await Promise.all([calls[0], calls[2], calls[3]])).toEqual(['a', 'no', 'b']);
      // Later calls do not wait for the dead one again.
      const next = run('c');
      await vi.advanceTimersByTimeAsync(5_100);
      expect(await next).toBe('c');
    } finally {
      vi.useRealTimers();
    }
  });
  it('knows an approval that was used before, and does not call it a failure of the call', async () => {
    const used = 'HostError: Error(Auth, ExistingValue)\n\nEvent log: nonce already exists for address';
    const chain = {
      build: () => ({}),
      server: {
        getAccount: async () => ({}),
        prepareTransaction: async () => {
          throw new Error(used);
        },
      },
    };
    const own = sponsorRelay(chain as never, Keypair.random());
    const late = withBackup(async () => {
      throw new Error('The operation was aborted due to timeout');
    }, own);
    expect(await late({ func: invoke(USDC, 'transfer'), auth: [] })).toMatchObject({
      success: false,
      why: 'earlier',
      error: expect.stringContaining('most likely went through'),
    });
  });
  it('never acts as its own account', () => {
    const func = invoke(USDC, 'transfer');
    const auth = [
      new xdr.SorobanAuthorizationEntry({
        credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
        rootInvocation: new xdr.SorobanAuthorizedInvocation({
          function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
            (func as { invokeContract: xdr.InvokeContractArgs }).invokeContract,
          ),
          subInvocations: [],
        }),
      }),
    ];
    expect(refusedBy(policy, { func, auth })).toMatch(/account/);
  });
  it('answers bad input and refused calls without sending them', async () => {
    const { post, sent } = setup();
    expect((await post('/api/relay', { func: 'AAAA', auth: [] })).status).toBe(400);
    expect((await post('/api/relay', { func: b64(invoke(OTHER, 'steal')), auth: [] })).status).toBe(403);
    expect(sent).toHaveLength(0);
    expect(
      (
        await post('/api/relay', {
          func: b64(invoke(REGISTRY, 'pay')),
          auth: [signedBy(someone, invoke(REGISTRY, 'pay')).toXdr('base64')],
        })
      ).body,
    ).toMatchObject({ success: true, hash: 'h' });
  });
  it.each([
    ['down', { unsent: true }],
    ['rejected', { unsent: true }],
    ['lost', {}],
    ['refused', { refused: true }],
    ['earlier', { refused: true, earlier: true }],
  ])('says of a call that ended as %s whether anything left', async (why, more) => {
    const { post } = setup({
      relay: async () => ({ success: false, why, error: 'No.' }),
    } as unknown as Partial<Context>);
    const func = invoke(REGISTRY, 'pay');
    const answer = await post('/api/relay', { func: b64(func), auth: [signedBy(someone, func).toXdr('base64')] });
    expect(answer).toEqual({ status: 422, body: { success: false, error: 'No.', ...more } });
  });
  it('pays for the vault, the notes factory, the cover pool and the example lending apps, and for notes only by their code, but not for passport readings', async () => {
    const PASSPORT = 'CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W';
    const COVER = 'CA2RTGJ4OCILALUAE65CJXN7Y7BWLSAO4M2URZAIUSA5JVML4KFP25FG';
    const VAULT = 'CA4YZWX2MW4IUPRXNUIH7TYEXPF4AAVLIJCU4U72C3NQRXNH3F55PH63';
    const NOTES = 'CCIX4FAZGAIJZS7V6CZ3MCSB7UECTKMLMZZL7IZ4UQFCWJ73DOXIQS2C';
    const NOTE = 'CCZBG7KJYMY6GHENVD22NZPF7FOFYBZTQURYTKJEH2U6ELCIFRDLOI55';
    const IMPOSTOR = 'CBOIWBM66WDVLKZGRSCZWHPRQEVFHHT5KUWWZWDFCJXGIWXH5XYJVCKG';
    const APP = 'CCUTBNFYXHPOXATA35FSUDET66BQZ26PBX6Y2PQEL6EFF7Q32TUG7AZA';
    const noteWasm = 'ab'.repeat(32);
    const instance = (hex: string) => ({
      val: {
        type: 'contractData',
        contractData: {
          val: {
            type: 'scvContractInstance',
            instance: {
              executable: { type: 'contractExecutableWasm', wasmHash: { value: Buffer.from(hex, 'hex') } },
            },
          },
        },
      },
    });
    const { post, sent } = setup({
      deployment: {
        network: 'test',
        registry: REGISTRY,
        tokens: { USDC, EURC: OTHER },
        id_salt: salt,
        ledger: 1,
        vault: VAULT,
        notes: NOTES,
        note_wasm_hash: noteWasm,
        passport: PASSPORT,
        cover: COVER,
        lenders: { alone: [APP, APP], shared: [APP, APP] },
      },
      chain: {
        server: { getContractData: async (id: string) => instance(id === NOTE ? noteWasm : 'cd'.repeat(32)) },
        read: async (func: xdr.HostFunction) => (readCall(func)!.fn === 'note_of' ? NOTE : new Uint8Array(32)),
      },
    } as unknown as Partial<Context>);
    const status = async (contract: string, fn: string) =>
      (
        await post('/api/relay', {
          func: b64(invoke(contract, fn)),
          auth: [signedBy(someone, invoke(contract, fn)).toXdr('base64')],
        })
      ).status;
    expect(await status(VAULT, 'deposit')).toBe(200);
    expect(await status(VAULT, 'finance')).toBe(200);
    expect(await status(NOTES, 'issue')).toBe(200);
    expect(await status(NOTE, 'redeem')).toBe(200);
    expect(await status(NOTE, 'transfer')).toBe(200);
    expect(await status(VAULT, 'upgrade')).toBe(403);
    expect(await status(NOTE, 'approve')).toBe(403);
    expect(await status(IMPOSTOR, 'redeem')).toBe(403);
    // Needs no signature, so anyone could repeat it at the relay's cost.
    expect(await status(PASSPORT, 'observe')).toBe(403);
    for (const fn of ['buy', 'claim', 'end', 'deposit', 'redeem']) expect(await status(COVER, fn)).toBe(200);
    expect(await status(COVER, 'approve')).toBe(403);
    for (const fn of ['sell', 'pay', 'settle', 'buy_back']) expect(await status(APP, fn)).toBe(200);
    // Only the manager may take money out, and it pays its own fee.
    expect(await status(APP, 'withdraw')).toBe(403);
    expect(sent).toHaveLength(14);
  });
  it('stops visitors who ask too often', async () => {
    const { app, post } = setup({ allow: async () => false });
    expect((await post('/api/relay', {})).status).toBe(429);
    for (const path of [
      'records',
      `records/${'a'.repeat(64)}`,
      'stats',
      'blocked',
      'passport',
      'ack-requests',
      `seller/${someone}/exposure`,
    ]) {
      expect((await app.request(`/api/${path}`)).status, path).toBe(429);
    }
  });
  it("never gives a token's refusal the registry's words", async () => {
    const refusedWith = async (contract: string, fn: string, code: number) => {
      const down = channelsRelay('https://relayer.invalid', 'key');
      vi.stubGlobal(
        'fetch',
        async () =>
          new Response(JSON.stringify({ success: false, error: `HostError: Error(Contract, #${code})` }), {
            status: 400,
          }),
      );
      try {
        return await down({ func: invoke(contract, fn), auth: [] });
      } finally {
        vi.unstubAllGlobals();
      }
    };
    expect(await refusedWith(REGISTRY, 'pledge', 2)).toMatchObject({
      code: 2,
      error: 'Another financier already owns this invoice.',
    });
    // Error 10 is NotOwner in the registry and "not enough money" in a token.
    expect(await refusedWith(REGISTRY, 'pay', 10)).toEqual({
      success: false,
      why: 'refused',
      error: 'The contract refused this call with its error 10.',
    });
    expect(await refusedWith(OTHER, 'deposit', 4)).toEqual({
      success: false,
      why: 'refused',
      error: 'The contract refused this call with its error 4.',
    });
  });
});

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

describe('blocked attempts', () => {
  const func = b64(invoke(REGISTRY, 'pledge', address(someone), xdr.ScVal.scvBytes(Buffer.alloc(32, 7))));
  it('logs a call once, after reproducing the refusal', async () => {
    const { app, post, ctx } = setup();
    await ctx.db.batch([
      [
        `INSERT INTO records (key, seller, level, jurisdiction, face, currency, test_key, status, offered, token, advance, owed, paid,
      external, registered_at, last_event, due) VALUES (?, 'S', 3, 0, '1', 'INR', 1, 2, 0, 'U', '8', '10', '0', 0, '2026-12-24T10:00:00Z', '1', 1)`,
        '07'.repeat(32),
      ],
    ]);
    expect((await post('/api/blocked', { func })).body).toMatchObject({ blocked: true, name: 'AlreadyPledged' });
    await post('/api/blocked', { func });
    const { blocked } = (await (await app.request('/api/blocked')).json()) as { blocked: object[] };
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({ fn: 'pledge', code: 2, key: '07'.repeat(32) });
    // The page of the invoice counts them all.
    await ctx.db.batch(
      Array.from({ length: 24 }, (_, i): [string, ...string[]] => [
        "INSERT INTO blocked (at, fn, code, key) VALUES (?, 'pledge', 2, ?)",
        `2026-12-24T10:00:${i + 10}Z`,
        '07'.repeat(32),
      ]),
    );
    expect(await (await app.request(`/api/records/${'07'.repeat(32)}`)).json()).toMatchObject({ refused: 25 });
  });
  it('gives the reason even when it cannot be logged', async () => {
    const { post, ctx } = setup();
    ctx.db.batch = async () => {
      throw new Error('D1_ERROR: daily row write limit');
    };
    expect(await post('/api/blocked', { func })).toMatchObject({
      status: 200,
      body: { blocked: true, name: 'AlreadyPledged' },
    });
  });
  it('ignores calls that would succeed', async () => {
    const { post, ctx } = setup();
    ctx.chain.refusal = async () => undefined;
    expect((await post('/api/blocked', { func })).body).toEqual({ blocked: false });
    expect(await ctx.db.all('SELECT * FROM blocked')).toHaveLength(0);
  });
});

describe('demo helpers', () => {
  it('asks the test network to create an account, and tries again when it fails', async () => {
    const { post, ctx } = setup();
    (ctx as { friendbot: string }).friendbot = 'https://friendbot.test';
    const asked: string[] = [];
    const answers = [
      new Error('network changed'),
      new Response('busy', { status: 502 }),
      new Response('{}', { status: 200 }),
    ];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      asked.push(String(url));
      const next = answers.shift()!;
      if (next instanceof Error) throw next;
      return next;
    }) as typeof fetch;
    try {
      expect((await post('/api/demo/account', { account: 'nobody' })).status).toBe(400);
      expect(await post('/api/demo/account', { account: someone })).toEqual({ status: 200, body: { ok: true } });
      expect(asked).toEqual(Array(3).fill(`https://friendbot.test?addr=${someone}`));
      answers.push(new Response('{"detail":"createAccountAlreadyExist"}', { status: 400 }));
      expect((await post('/api/demo/account', { account: someone })).status).toBe(200);
    } finally {
      globalThis.fetch = real;
    }
  });
  it('make documents that the SDK reads, for companies that cannot exist', () => {
    const india = demoInvoice('IN', 897.62, invoiceKey);
    expect(parseIndiaQr(india.document)).toMatchObject({ face: 89762n, sellerGstin: india.identifier, issuer: 'TEST' });
    expect(isMadeUp(Jurisdiction.India, india.identifier)).toBe(true);
    const [one, two] = [india.document, india.twin!].map(parseIndiaQr) as [
      ReturnType<typeof parseIndiaQr>,
      ReturnType<typeof parseIndiaQr>,
    ];
    expect([two.sellerGstin, two.buyerGstin, two.face]).toEqual([one.sellerGstin, one.buyerGstin, one.face]);
    expect(two.documentNumber).not.toBe(one.documentNumber);
    for (let i = 0; i < 200; i++) expect(isMadeUp(Jurisdiction.Brazil, testCnpj())).toBe(true);
    const brazil = demoInvoice('BR', 100, invoiceKey);
    expect(parseChave(brazil.document).issuer).toBe(brazil.identifier);
  });
  it('refuse identifiers that may belong to someone', async () => {
    // Published by Banco do Brasil and by the GST portal's own sample.
    expect(isMadeUp(Jurisdiction.Brazil, '00000000000191')).toBe(false);
    expect(isMadeUp(Jurisdiction.India, '29AABCT1332L000')).toBe(false);
    const { post, sent } = setup();
    const func = b64(invoke(REGISTRY, 'bind', address(someone), u32(0), xdr.ScVal.scvBytes(Buffer.alloc(32))));
    expect((await post('/api/demo/bind', { func, auth: [], identifier: '29AABCT1332L000' })).body.error).toMatch(
      /made-up/,
    );
    expect((await post('/api/demo/bind', { func, auth: [], identifier: '00ABCDE1234T1ZT' })).body.error).toMatch(
      /match/,
    );
    const hash = Buffer.from(identifierHash(fromHex(salt), '00ABCDE1234T1ZT'));
    const good = b64(invoke(REGISTRY, 'bind', address(someone), u32(0), xdr.ScVal.scvBytes(hash)));
    expect((await post('/api/demo/bind', { func: good, auth: [], identifier: '00ABCDE1234T1ZT' })).status).toBe(200);
    expect(sent).toHaveLength(1);
  });
  it('fund an account once', async () => {
    const { post, sent } = setup();
    expect((await post('/api/demo/fund', { account: someone })).status).toBe(200);
    expect((await post('/api/demo/fund', { account: someone })).status).toBe(422);
    expect((await post('/api/demo/fund', { account: 'me' })).status).toBe(400);
    expect(sent).toHaveLength(1);
  });
  it('fund an empty account, and only an empty one, while the database takes no writes', async () => {
    const held = 20_000_0000000n;
    const { post, ctx, sent } = setup();
    ctx.db.batch = async () => {
      throw new Error('D1_ERROR: daily row write limit');
    };
    ctx.chain.read = (async (f: xdr.HostFunction) =>
      scValToNative(readCall(f)!.args[0]!) === someone ? 0n : held) as never;
    expect((await post('/api/demo/fund', { account: someone })).status).toBe(200);
    ctx.chain.read = (async (f: xdr.HostFunction) =>
      scValToNative(readCall(f)!.args[0]!) === someone ? 1n : held) as never;
    expect((await post('/api/demo/fund', { account: someone })).status).toBe(422);
    expect(sent).toHaveLength(1);
  });
  it('counts a gift that the first relayer paid without saying so', async () => {
    const { post, ctx } = setup({
      relay: async () => ({ success: false, why: 'earlier', error: 'used' }),
    });
    expect((await post('/api/demo/fund', { account: someone })).body).toMatchObject({ success: true });
    expect(await ctx.db.all('SELECT account FROM faucet')).toEqual([{ account: someone }]);
    expect((await post('/api/demo/fund', { account: someone })).body).toMatchObject({
      error: 'Each account gets test money once. Use another account to go on.',
    });
  });
  it('let an account try again when funding failed', async () => {
    const { post, ctx } = setup({ relay: async () => ({ success: false, why: 'down', error: 'busy' }) });
    expect((await post('/api/demo/fund', { account: someone })).body.error).toBe('busy');
    expect(await ctx.db.all('SELECT * FROM faucet')).toHaveLength(0);
  });
});

describe('demo seller', () => {
  it('offers an invoice due in 60 days, or in minutes for trying cover', async () => {
    const { ctx, post, sent } = setup({
      chain: {
        signed: async (func: unknown) => ({ func, auth: [] }),
        server: { pollTransaction: async () => ({ status: 'SUCCESS' }) },
      },
    } as unknown as Partial<Context>);
    expect((await post('/api/demo/offer', {})).status).toBe(422);
    ctx.deployment.showcase = { seller_gstin: '27AAPFU0939F1ZV' } as Deployment['showcase'];
    const now = Date.now() / 1000;
    expect((await post('/api/demo/offer', {})).body).toMatchObject({ mock: true, success: true });
    expect((await post('/api/demo/offer', { soon: true })).body).toMatchObject({ mock: true, success: true });
    expect((await post('/api/demo/offer', { only: someone })).body).toMatchObject({ mock: true, success: true });
    expect((await post('/api/demo/offer', { only: 'me' })).status).toBe(400);
    const ask = (i: number) =>
      scValToNative(readCall((sent[i] as { func: xdr.HostFunction }).func)!.args[2]!) as {
        financier: unknown;
        expires: bigint;
      };
    expect([ask(1).financier, ask(5).financier]).toEqual([null, someone]);
    // Each offer is two calls: register, then ask.
    const due = (i: number) =>
      Number(scValToNative(readCall((sent[i] as { func: xdr.HostFunction }).func)!.args[2]!)) - now;
    expect(due(0)).toBeGreaterThan(59 * 86_400);
    expect(due(2)).toBeGreaterThan(170);
    expect(due(2)).toBeLessThan(200);
    // Nobody is offered an invoice whose due date has passed.
    expect(Number(ask(3).expires) - now).toBeCloseTo(due(2), 0);
    expect(Number(ask(1).expires) - now).toBeGreaterThan(29 * 86_400);
  });
});

describe('a demo offer on a slow ledger', () => {
  const offer = async (made: () => Promise<object>) => {
    const { ctx, post, sent } = setup({
      chain: { signed: async (func: unknown) => ({ func, auth: [] }), server: { pollTransaction: made } },
    } as unknown as Partial<Context>);
    ctx.deployment.showcase = { seller_gstin: '27AAPFU0939F1ZV' } as Context['deployment']['showcase'];
    return { ...(await post('/api/demo/offer', {})), sent: sent.length };
  };
  it('ends with a reason, and does not offer what is not in the register', async () => {
    const slow = { status: 422, sent: 1, body: { mock: true, success: false, error: expect.stringMatching(/slow/) } };
    expect(await offer(async () => ({ status: 'NOT_FOUND' }))).toEqual(slow);
    expect(
      await offer(async () => {
        throw new Error('HTTP 503');
      }),
    ).toEqual(slow);
    expect(await offer(async () => ({ status: 'FAILED' }))).toMatchObject({ status: 422, sent: 1 });
  });
  it('asks again while a server does not know the new invoice yet', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      let behind = 2;
      const { post, ctx, sent } = setup({
        chain: {
          signed: async (func: xdr.HostFunction) => {
            if (readCall(func)!.fn === 'ask' && behind-- > 0) throw new Error('HostError: Error(Contract, #20)');
            return { func, auth: [] };
          },
          server: { pollTransaction: async () => ({ status: 'SUCCESS' }) },
        },
      } as unknown as Partial<Context>);
      ctx.deployment.showcase = { seller_gstin: '27AAPFU0939F1ZV' } as Context['deployment']['showcase'];
      const offered = post('/api/demo/offer', {});
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await offered).toMatchObject({ status: 200, body: { success: true } });
      expect(sent).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it('is finished when the visitor leaves, and may come without a body', async () => {
    const { app, ctx } = setup({
      chain: {
        signed: async (func: unknown) => ({ func, auth: [] }),
        server: { pollTransaction: async () => ({ status: 'SUCCESS' }) },
      },
    } as unknown as Partial<Context>);
    ctx.deployment.showcase = { seller_gstin: '27AAPFU0939F1ZV' } as Context['deployment']['showcase'];
    const work: Promise<unknown>[] = [];
    const worker = { waitUntil: (p: Promise<unknown>) => void work.push(p), passThroughOnException: () => undefined };
    const r = await app.request('/api/demo/offer', { method: 'POST' }, {}, worker as never);
    expect(r.status).toBe(200);
    expect(work).toHaveLength(1);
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
