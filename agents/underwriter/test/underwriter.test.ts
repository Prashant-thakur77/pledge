// The agent with a service and a network that this file plays: what it spends, and what it thinks it spent.
import { Account, Address, Keypair, Networks, SorobanDataBuilder, nativeToScVal, rpc, xdr } from '@stellar/stellar-sdk';
import { Level } from '@pledge/sdk';
import { hostCall } from '@pledge/wallet';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { refused } from '../../../packages/sdk/test/events.ts';
import type { Application } from '../src/decide.ts';
import { memo } from '../src/memo.ts';
import { Underwriter } from '../src/underwrite.ts';

const REGISTRY = 'CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ';
const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const seller = Keypair.random().publicKey();
const application: Application = { name: 'Steel parts', seller, document: 'a.b.c', advance: 2 };
const in60Days = BigInt(Math.floor(Date.now() / 1000) + 60 * 86_400);

type Call = { fn: string; args: xdr.ScVal[] };
const json = (body: object, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const no = (contract: string, code: number) => ({
  error: `HostError: Error(Contract, #${code})`,
  events: [refused(contract, code)],
});

/** One account on a network, and the service in front of it. A test changes what they answer. An account that holds
 * `null` cannot hold USDC yet. */
function world({ holds = 25_0000000n as bigint | null } = {}) {
  const key = Keypair.random();
  const me = key.publicKey();
  const w = {
    holds,
    asked: [] as string[],
    trustlines: 0,
    relay: (): Response | Promise<Response> => json({ success: true, hash: 'pledged', status: 'confirmed' }),
    gift: (): Response => {
      w.holds = 25_0000000n;
      return json({ mock: true, success: true, hash: 'gift', status: 'confirmed' });
    },
    /** What the ledger says of a transaction. */
    found: (_: string): object => ({
      status: 'SUCCESS',
      returnValue: nativeToScVal({ advance: 2_0000000n }, { type: { advance: ['symbol', 'i128'] } }),
    }),
    /** What the register refuses a sale with. */
    sale: undefined as object | undefined,
  };
  const approval = (func: xdr.HostFunction) =>
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: Address.fromString(me).toScAddress(),
          nonce: 1n,
          signatureExpirationLedger: 0,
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
  const answer = ({ fn }: Call): xdr.ScVal => {
    if (fn === 'inspect')
      return nativeToScVal({
        key: Buffer.alloc(32, 7),
        jurisdiction: 0,
        seller_ref: null,
        buyer_ref: Buffer.alloc(32),
      });
    if (fn === 'quote_max_advance') return nativeToScVal(8_0000000n, { type: 'i128' });
    if (fn === 'record') return nativeToScVal({ due: in60Days });
    if (fn === 'balance') return nativeToScVal(w.holds, { type: 'i128' });
    return xdr.ScVal.scvVoid();
  };
  const server = {
    getHealth: async () => ({ latestLedger: 100 }),
    getAccount: async (id: string) => new Account(id, '1'),
    simulateTransaction: async (tx: { operations: { func: ReturnType<typeof hostCall> }[] }) => {
      const { func } = tx.operations[0]!;
      const call = (func as xdr.HostFunction & { invokeContract: xdr.InvokeContractArgs }).invokeContract;
      const fn = String(call.functionName);
      if (fn === 'balance' && w.holds === null) return no(USDC, 13);
      if (fn === 'pledge' && w.sale) return w.sale;
      return {
        transactionData: new SorobanDataBuilder(),
        result: { auth: fn === 'pledge' ? [approval(func)] : [], retval: answer({ fn, args: call.args }) },
      };
    },
    sendTransaction: async () => {
      w.trustlines++;
      w.holds ??= 0n;
      return { status: 'PENDING', hash: 'trust' };
    },
    pollTransaction: async (hash: string) => {
      if (!hash) throw new Error('no such transaction');
      return { status: 'SUCCESS' };
    },
    getTransaction: async (hash: string) => w.found(hash),
  } as unknown as rpc.Server;
  const receipt = Buffer.from(JSON.stringify({ success: true, transaction: 'paid', network: 'stellar:testnet' }));
  const service = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(new Request(input, init).url);
    w.asked.push(pathname);
    if (pathname === '/api/config')
      return json({
        registry: REGISTRY,
        rpc_url: 'https://rpc.test',
        passphrase: Networks.TESTNET,
        friendbot: 'https://friendbot.test/',
        usdc_issuer: seller,
        tokens: { USDC },
      });
    if (pathname.startsWith('/v1/check/'))
      return json(
        { registered: true, free: true, status: 'Registered', level: 3, currency: 'INR', exposure_bucket: '0' },
        200,
        {
          'PAYMENT-RESPONSE': receipt.toString('base64'),
        },
      );
    if (pathname === '/api/relay') return w.relay();
    if (pathname === '/api/demo/fund') return w.gift();
    throw new Error(`nothing at ${pathname}`);
  }) as typeof fetch;
  const start = (advanceBudget = 3) =>
    Underwriter.start({
      api: 'https://service.test',
      key,
      checkBudget: 0.01,
      advanceBudget,
      rules: { minLevel: Level.GovSigned, minDays: 7, maxLateShare: 0.25 },
      fetch: service,
      server,
    });
  return { w, start };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the budget for advances', () => {
  it('counts an advance that was paid', async () => {
    const { w, start } = world();
    const agent = await start();
    expect((await agent.run(application)).financed).toEqual({ hash: 'pledged', advance: 2 });
    expect(agent.spent.advances).toBe(2);
    // The next one would go over it, so nothing is sent.
    expect((await agent.run(application)).financed).toEqual({ refused: 'The budget for advances is used up.' });
    expect(w.asked.filter((p) => p === '/api/relay')).toHaveLength(1);
  });

  it('gets back what the register refused, before anyone signed or on the ledger', async () => {
    const { w, start } = world();
    const agent = await start();
    w.sale = no(REGISTRY, 2);
    const taken = { refused: 'Another financier already owns this invoice.' };
    expect((await agent.run(application)).financed).toEqual(taken);
    expect(w.asked).not.toContain('/api/relay');
    w.sale = undefined;
    w.found = () => ({ status: 'FAILED', diagnosticEventsXdr: [refused(REGISTRY, 2)] });
    expect((await agent.run(application)).financed).toEqual(taken);
    w.relay = () => json({ success: false, error: taken.refused, code: 2, refused: true }, 422);
    expect((await agent.run(application)).financed).toEqual(taken);
    expect(agent.spent.advances).toBe(0);
  });

  it.each<[string, () => Response]>([
    ['counts too many calls', () => json({ error: 'Too many requests. Try again in a minute.' }, 429)],
    [
      'does not pay for such calls',
      () => json({ success: false, error: 'This service only pays for contract calls.' }, 403),
    ],
    [
      'says that it sent nothing',
      () => json({ success: false, error: 'The account that pays the fees is busy.', unsent: true }, 422),
    ],
  ])('gets back what was never sent, when the service %s', async (_, answer) => {
    const { w, start } = world();
    const agent = await start();
    w.relay = answer;
    expect((await agent.run(application)).financed).toEqual({ refused: expect.any(String) });
    expect(agent.spent.advances).toBe(0);
  });

  it.each<[string, (w: ReturnType<typeof world>['w']) => void]>([
    [
      'the answer of the relay was lost',
      (w) => {
        w.relay = () => Promise.reject(new TypeError('fetch failed'));
      },
    ],
    [
      'the relay does not know',
      (w) => {
        w.relay = () =>
          json({ success: false, error: 'The network has not confirmed this call yet. It may still go through.' }, 422);
      },
    ],
    [
      'the approval had been used, so an earlier transaction paid',
      (w) => {
        w.relay = () => json({ success: false, error: 'used a moment ago', refused: true, earlier: true }, 422);
      },
    ],
    [
      'no ledger has it in time',
      (w) => {
        w.found = () => ({ status: 'NOT_FOUND' });
      },
    ],
  ])('stays used when %s', async (_, happens) => {
    vi.useFakeTimers();
    const { w, start } = world();
    const agent = await start();
    happens(w);
    const run = agent.run(application);
    await vi.advanceTimersByTimeAsync(140_000);
    const outcome = await run;
    expect(outcome.financed).toEqual({ unsure: expect.any(String) });
    expect(agent.spent.advances).toBe(2);
    expect(memo([outcome], agent.spent)).toMatch(/Not known if it was financed, so the advance counts as spent: \w/);
    // If the first payment lands after all, a second one would go over what the owner allowed.
    const sent = w.asked.filter((p) => p === '/api/relay').length;
    expect((await agent.run(application)).financed).toEqual({ refused: 'The budget for advances is used up.' });
    expect(w.asked.filter((p) => p === '/api/relay')).toHaveLength(sent);
  });
});

describe('test money', () => {
  const gifts = (w: ReturnType<typeof world>['w']) => w.asked.filter((p) => p === '/api/demo/fund').length;

  it('is asked for once more after a run that got none', async () => {
    const { w, start } = world({ holds: null });
    const give = w.gift;
    w.gift = () => json({ mock: true, success: false, error: 'The demo treasury is empty for today.' }, 422);
    await expect(start()).rejects.toThrow('No test USDC: The demo treasury is empty for today.');
    expect([w.trustlines, w.holds]).toEqual([1, 0n]);
    w.gift = give;
    await start();
    expect([w.trustlines, w.holds, gifts(w)]).toEqual([1, 25_0000000n, 2]);
    await start();
    expect(gifts(w)).toBe(2);
  });

  it('may come in a transaction that the service cannot name', async () => {
    const { w, start } = world({ holds: 0n });
    w.gift = () => json({ mock: true, success: true, hash: '', status: 'sent earlier' });
    await start();
    expect(gifts(w)).toBe(1);
  });

  it('may have come although the service says that it did not', async () => {
    const { w, start } = world({ holds: 0n });
    w.gift = () => {
      w.holds = 25_0000000n;
      return json({ mock: true, success: false, error: 'Each account gets test money once.' }, 422);
    };
    await start();
  });

  it('is not asked for because the network was silent', async () => {
    const { w, start } = world();
    Object.defineProperty(w, 'holds', {
      get: () => {
        throw new Error('HTTP 503');
      },
    });
    await expect(start()).rejects.toThrow('503');
    expect(gifts(w)).toBe(0);
  });
});
