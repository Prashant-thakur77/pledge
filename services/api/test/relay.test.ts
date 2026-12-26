// The two relays between a visitor and the ledger: when one stands in for the other, and what a failed call says.
import { Keypair, xdr } from '@stellar/stellar-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { auth, refused, used } from '../../../packages/sdk/test/events.ts';
import { createApp } from '../src/app.ts';
import { invoke } from '../src/chain.ts';
import type { Context } from '../src/context.ts';
import { GIFT_IS_OPEN_MS } from '../src/demo.ts';
import { type Relay, type RelayResult, channelsRelay, sponsorRelay, withBackup } from '../src/relay.ts';
import { openSqlite } from '../src/sqlite.ts';
import { signedBy } from './signed.ts';

const REGISTRY = 'CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ';
const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const HOSTED = 'https://relayer.invalid';
const someone = Keypair.random().publicKey();
const pledge = { func: invoke(REGISTRY, 'pledge'), auth: [] };
const ok: RelayResult = { success: true, hash: 'b', status: 'confirmed' };

/** What the hosted relayer answers. An error stands for a connection that broke. */
const answers = (answer: () => Response | Error) =>
  vi.stubGlobal('fetch', async () => {
    const said = answer();
    if (said instanceof Error) throw said;
    return said;
  });
const said = (status: number, body?: object) => new Response(body ? JSON.stringify(body) : '<html>', { status });

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the hosted relayer, with our own key behind it', () => {
  const through = async (answer: Response | Error) => {
    answers(() => answer);
    let backups = 0;
    const backup: Relay = async () => (backups++, ok);
    return { result: await withBackup(channelsRelay(HOSTED, 'key'), backup)(pledge), backups };
  };

  it.each<[string, Response | Error]>([
    [
      'is full',
      said(503, {
        success: false,
        error: 'Too many transactions queued',
        data: { code: 'POOL_CAPACITY', details: {} },
      }),
    ],
    ['is full, and calls that our mistake', said(400, { success: false, error: 'x', data: { code: 'POOL_CAPACITY' } })],
    ['counts too many calls', said(429, { error: 'Rate limit exceeded' })],
    ['breaks', said(500, { error: 'Internal Server Error' })],
    ['does not know our key', said(401, { error: 'Unauthorized' })],
    ['wants money', said(402)],
    ['bars us', said(403, { error: 'Forbidden' })],
    ['is not there', said(502)],
    ['has moved', said(404)],
    ['takes too long', said(504, { success: false, error: 'timed out', data: { code: 'WAIT_TIMEOUT' } })],
    ['cannot be reached', new TypeError('fetch failed')],
  ])('does not stop a call when it %s', async (_, answer) => {
    expect(await through(answer)).toEqual({ result: ok, backups: 1 });
  });

  it.each<[string, Response, object]>([
    [
      'the contract refused',
      said(400, { success: false, error: 'HostError: Error(Contract, #2)', data: { code: 'SIMULATION_FAILED' } }),
      { why: 'refused', code: 2, error: 'Another financier already owns this invoice.' },
    ],
    [
      'the contract refused, whatever the status',
      said(500, { success: false, error: 'failed', data: { details: 'HostError: Error(Contract, #2)' } }),
      { why: 'refused', code: 2 },
    ],
    [
      'failed on the ledger',
      said(400, { success: false, error: 'Transaction failed', data: { code: 'ONCHAIN_FAILED' } }),
      { why: 'refused', error: 'Transaction failed' },
    ],
    [
      'the relayer looked at and turned down',
      said(400, { success: false, error: 'Fee too high', data: { code: 'FEE_LIMIT_EXCEEDED', details: { fee: 9 } } }),
      { why: 'rejected', error: 'Fee too high' },
    ],
  ])('does not send again a call that %s', async (_, answer, expected) => {
    const { result, backups } = await through(answer);
    expect(result).toMatchObject({ success: false, ...expected });
    expect(backups).toBe(0);
  });

  it('does not take the no of the backup for the end of a call that may have gone through', async () => {
    const late = said(504, { success: false, error: 'timed out', data: { code: 'WAIT_TIMEOUT' } });
    const after = async (func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[]) => {
      answers(() => late.clone());
      const no: RelayResult = { success: false, why: 'refused', error: 'The contract refused this call.' };
      return withBackup(channelsRelay(HOSTED, 'key'), async () => no)({ func, auth });
    };
    const signed = (func: xdr.HostFunction) => [signedBy(someone, func)];
    // Whoever settles an invoice needs no signature, so a second try is refused as settled, not as signed before.
    const settle = invoke(REGISTRY, 'settle');
    expect(await after(settle, [])).toMatchObject({ why: 'lost' });
    // The example app looks for the deal before the signature.
    const back = invoke(REGISTRY, 'buy_back');
    expect(await after(back, signed(back))).toMatchObject({ why: 'lost' });
    // The register looks at the signature first. It was not used, so the first try did not go through.
    const sale = invoke(REGISTRY, 'pledge');
    expect(await after(sale, signed(sale))).toMatchObject({ why: 'refused' });
  });

  it("does not show a visitor the relayer's data", async () => {
    answers(() => said(503, { error: 'Too many transactions queued', data: { code: 'POOL_CAPACITY' } }));
    const alone = await channelsRelay(HOSTED, 'key')(pledge);
    expect(alone).toEqual({ success: false, why: 'down', error: 'Too many transactions queued' });
    answers(() => said(502));
    expect(await channelsRelay(HOSTED, 'key')(pledge)).toMatchObject({ error: 'relayer answered 502' });
  });
});

/** A ledger as the service's own key sees it. Each of `polls` is what becomes of the next transaction. */
function ledger({
  prepare = () => undefined as void,
  sends = [] as object[],
  polls = [] as object[],
  simulate = async (): Promise<object> => ({}),
} = {}) {
  const log = { built: 0, sent: 0, signed: 0 };
  const chain = {
    build: () => (log.built++, { operations: [], sign: () => undefined }),
    signed: async (func: xdr.HostFunction) => (log.signed++, { func, auth: [] }),
    read: async () => 0n,
    simulate,
    server: {
      getAccount: async () => ({}),
      prepareTransaction: async (tx: unknown) => (prepare(), tx),
      sendTransaction: async () => (log.sent++, sends.shift() ?? { status: 'PENDING', hash: `tx${log.sent}` }),
      pollTransaction: async () => polls.shift() ?? { status: 'SUCCESS' },
    },
  };
  return { chain, log, relay: sponsorRelay(chain as never, Keypair.random(), 1) };
}
const failed = (...diagnosticEventsXdr: xdr.DiagnosticEvent[]) => ({ status: 'FAILED', diagnosticEventsXdr });

describe('our own key', () => {
  it('tells the slower of two financiers who won, from the events of the ledger', async () => {
    const { relay } = ledger({ polls: [failed(refused(REGISTRY, 2))] });
    expect(await relay(pledge)).toEqual({
      success: false,
      why: 'refused',
      code: 2,
      error: 'Another financier already owns this invoice.',
    });
  });

  it("does not read a token's error on the ledger as one of the register's", async () => {
    const { relay } = ledger({ polls: [failed(refused(USDC, 10))] });
    expect(await relay(pledge)).toEqual({
      success: false,
      why: 'refused',
      error: 'There is not enough money in this account.',
    });
  });

  it('asks the contract once more when the server kept no events', async () => {
    const { relay } = ledger({
      polls: [{ status: 'FAILED' }],
      simulate: async () => ({ error: 'HostError: Error(Contract, #2)', events: [refused(REGISTRY, 2)] }),
    });
    expect(await relay(pledge)).toMatchObject({ why: 'refused', code: 2 });
    const silent = ledger({
      polls: [{ status: 'FAILED' }],
      simulate: async () => {
        throw new Error('offline');
      },
    });
    expect(await silent.relay(pledge)).toMatchObject({ success: false, why: 'refused' });
  });

  it('knows on the ledger too that an approval had been used', async () => {
    const { relay } = ledger({ polls: [failed(used(USDC))] });
    expect(await relay(pledge)).toMatchObject({ success: false, why: 'earlier' });
    const forged = ledger({ polls: [failed(auth(USDC, xdr.ScErrorCode.scecInvalidAction))] });
    expect(await forged.relay(pledge)).toMatchObject({ success: false, why: 'refused' });
  });

  it('waits for a transaction that the network already has', async () => {
    const { relay, log } = ledger({ sends: [{ status: 'DUPLICATE', hash: 'again' }] });
    expect(await relay(pledge)).toEqual({ success: true, hash: 'again', status: 'confirmed' });
    expect(log.sent).toBe(1);
  });

  const inTheWay = { status: 'ERROR', hash: 'x', errorResult: { result: { type: 'txBadSeq' } } };
  it('builds a call again when another transaction used its sequence number', async () => {
    const { relay, log } = ledger({ sends: [inTheWay, { status: 'TRY_AGAIN_LATER', hash: 'y' }] });
    expect(await relay(pledge)).toMatchObject({ success: true, hash: 'tx3' });
    expect(log).toMatchObject({ built: 3, sent: 3 });
  });

  it('stops after three tries, and at once when the network will not have the call', async () => {
    const busy = ledger({ sends: Array(9).fill(inTheWay) });
    expect(await busy.relay(pledge)).toMatchObject({ success: false, why: 'down' });
    expect(busy.log.sent).toBe(3);
    const poor = ledger({ sends: [{ ...inTheWay, errorResult: { result: { type: 'txInsufficientBalance' } } }] });
    expect(await poor.relay(pledge)).toMatchObject({ why: 'rejected', error: 'not accepted: txInsufficientBalance' });
    expect(poor.log.sent).toBe(1);
  });
});

describe('a gift that the hosted relayer sent without saying so', () => {
  /** A service whose hosted relayer gives no clear answer, with this ledger behind it. */
  const serve = (behind: ReturnType<typeof ledger>) => {
    answers(() => said(500, { error: 'Internal Server Error' }));
    const ctx = {
      deployment: { registry: REGISTRY, tokens: { USDC, EURC: USDC } },
      db: openSqlite(),
      chain: behind.chain,
      relay: withBackup(channelsRelay(HOSTED, 'key'), behind.relay),
      demo: { treasury: Keypair.random() },
      allow: async () => true,
    } as unknown as Context;
    const app = createApp(() => ctx);
    const ask = async () =>
      (await (
        await app.request('/api/demo/fund', {
          method: 'POST',
          headers: { 'cf-connecting-ip': '1.2.3.4' },
          body: JSON.stringify({ account: someone }),
        })
      ).json()) as object;
    return { ctx, ask };
  };
  const once = { error: 'Each account gets test money once. Use another account to go on.' };

  it('counts, when it was on the ledger before the backup looked', async () => {
    const behind = ledger({
      prepare: () => {
        throw new Error('HostError: Error(Auth, ExistingValue)');
      },
    });
    const { ask } = serve(behind);
    expect(await ask()).toEqual({ mock: true, success: true, hash: '', status: 'sent earlier' });
    expect(await ask()).toMatchObject(once);
    expect(behind.log.signed).toBe(1);
  });

  it('counts, when it landed between the look of the backup and its ledger', async () => {
    const behind = ledger({ polls: [failed(used(USDC))] });
    const { ask } = serve(behind);
    expect(await ask()).toMatchObject({ success: true, status: 'sent earlier' });
    expect(await ask()).toMatchObject(once);
    expect(behind.log.signed).toBe(1);
  });

  it('is not given again while it may still arrive, and only to an account that got nothing', async () => {
    const behind = ledger({
      prepare: () => {
        throw new Error('fetch failed');
      },
    });
    const { ask } = serve(behind);
    expect(await ask()).toEqual({
      mock: true,
      success: false,
      error: 'The network has not confirmed this call yet. It may still go through.',
    });
    expect(await ask()).toMatchObject(once);
    expect(behind.log.signed).toBe(1);

    const now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now + GIFT_IS_OPEN_MS + 1_000);
    behind.chain.read = async () => 25_0000000n;
    expect(await ask()).toMatchObject(once);
    expect(behind.log.signed).toBe(1);
    behind.chain.read = async () => 0n;
    behind.chain.server.prepareTransaction = async (tx) => tx;
    expect(await ask()).toMatchObject({ success: true, status: 'confirmed' });
    expect(behind.log.signed).toBe(2);
    expect(await ask()).toMatchObject(once);
  });

  it('that nobody sent leaves no trace', async () => {
    const behind = ledger();
    const { ctx, ask } = serve(behind);
    answers(() => said(429, { error: 'Rate limit exceeded' }));
    behind.chain.server.getAccount = async () => {
      throw new Error('fetch failed');
    };
    expect(await ask()).toMatchObject({ success: false, error: 'fetch failed' });
    expect(await ctx.db.all('SELECT * FROM faucet')).toEqual([]);
    expect(await ctx.db.all('SELECT n FROM gifts')).toEqual([{ n: 0 }]);
  });
});
