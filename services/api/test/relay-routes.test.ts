// What the service sends to the ledger for a visitor, what it turns away, and which refusals it writes down.
import { Keypair, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import { address, invoke, readCall } from '../src/chain.ts';
import type { Context } from '../src/context.ts';
import {
  type Relay,
  type RelayResult,
  channelsRelay,
  inTurn,
  refusedBy,
  sponsorRelay,
  withBackup,
} from '../src/relay.ts';
import { OTHER, REGISTRY, USDC, b64, salt, setup, someone } from './server.ts';
import { signedBy } from './signed.ts';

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
