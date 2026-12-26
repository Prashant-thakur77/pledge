// Test money and test invoices for visitors: made up, limited, and honest when the ledger is slow.
import { nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { Jurisdiction, fromHex, identifierHash, parseChave, parseIndiaQr } from '@pledge/sdk';
import { describe, expect, it, vi } from 'vitest';
import { address, invoke, readCall } from '../src/chain.ts';
import type { Context, Deployment } from '../src/context.ts';
import { demoInvoice, isMadeUp, testCnpj } from '../src/demo.ts';
import { REGISTRY, b64, salt, invoiceKey, setup, someone } from './server.ts';

const u32 = (n: number) => nativeToScVal(n, { type: 'u32' });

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
