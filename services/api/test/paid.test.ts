import { Level, Status } from '@pledge/sdk';
import type { FacilitatorClient } from '@x402/core/http';
import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';
import type { Context } from '../src/context.ts';
import { PaidCheck } from '../src/paid.ts';

const KEY = 'ab'.repeat(32);
const payTo = Keypair.random().publicKey();
const record = {
  level: Level.GovSigned,
  seller: payTo,
  face: 89762n,
  currency: 'INR',
  due: 1_800_000_000n,
  status: Status.Registered,
  test_key: true,
};

function setup(read: (fn: string) => unknown, settles = true) {
  const facilitator = {
    getSupported: vi.fn(async () => ({
      kinds: [{ x402Version: 2, scheme: 'exact', network: 'stellar:testnet', extra: { areFeesSponsored: true } }],
      extensions: [],
      signers: {},
    })),
    verify: vi.fn(async () => ({ isValid: true, payer: payTo })),
    settle: vi.fn(async () =>
      settles
        ? { success: true, transaction: 'cafe', network: 'stellar:testnet', payer: payTo }
        : { success: false, errorReason: 'insufficient_funds', transaction: '', network: 'stellar:testnet' },
    ),
  };
  const ctx = {
    deployment: { registry: 'CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ' },
    chain: {
      readAt: async (func: { invokeContract: { functionName: unknown } }) => ({
        value: read(String(func.invokeContract.functionName)),
        ledger: 42,
      }),
    },
    paid: new PaidCheck({
      network: 'stellar:testnet',
      payTo,
      price: '$0.001',
      facilitator: facilitator as unknown as FacilitatorClient,
    }),
    allow: async () => true,
  } as unknown as Context;
  const app = createApp(() => ctx);
  const get = (headers: Record<string, string> = {}, key = KEY) => app.request(`http://x/v1/check/${key}`, { headers });
  /** Asks, reads the price and asks again with a payment. */
  const pay = async () => {
    const demand = JSON.parse(Buffer.from((await get()).headers.get('PAYMENT-REQUIRED')!, 'base64').toString());
    const payment = {
      x402Version: 2,
      resource: demand.resource,
      accepted: demand.accepts[0],
      payload: { transaction: 'AAAA' },
    };
    return get({ 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify(payment)).toString('base64') });
  };
  return { ctx, facilitator, get, pay };
}

describe('paid check', () => {
  it('names its price before it answers', async () => {
    const { get, facilitator } = setup(() => record);
    const r = await get();
    expect(r.status).toBe(402);
    const { accepts } = JSON.parse(Buffer.from(r.headers.get('PAYMENT-REQUIRED')!, 'base64').toString());
    expect(accepts).toEqual([expect.objectContaining({ network: 'stellar:testnet', amount: '10000', payTo })]);
    expect(facilitator.settle).not.toHaveBeenCalled();
  });

  it('answers once paid, with ranges in place of amounts', async () => {
    const { pay, facilitator } = setup((fn) => (fn === 'record' ? record : 1_250_000n));
    const r = await pay();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      key: KEY,
      registered: true,
      free: true,
      status: 'Registered',
      level: 3,
      level_name: 'GovSigned',
      test_key: true,
      currency: 'INR',
      face_bucket: '500-1000',
      exposure_bucket: '10000-20000',
      due: 1_800_000_000,
      ledger: 42,
    });
    expect(r.headers.get('PAYMENT-RESPONSE')).toBeTruthy();
    expect(facilitator.settle).toHaveBeenCalledOnce();
  });

  it('says that an invoice is unknown', async () => {
    expect(await (await setup(() => undefined).pay()).json()).toMatchObject({
      registered: false,
      free: false,
      status: 'NotRegistered',
    });
  });

  it('takes no payment when the answer fails', async () => {
    const { pay, facilitator } = setup(() => {
      throw new Error('the network is down');
    });
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    expect((await pay()).status).toBe(500);
    expect(facilitator.settle).not.toHaveBeenCalled();
  });

  it('keeps the answer when the payment does not settle', async () => {
    const r = await setup((fn) => (fn === 'record' ? record : 0n), false).pay();
    expect(r.status).toBe(402);
    expect(await r.text()).not.toContain('GovSigned');
  });

  it('asks for no payment when the key is wrong or payments are off', async () => {
    const { get, ctx } = setup(() => record);
    expect((await get({}, 'abc')).status).toBe(400);
    delete (ctx as { paid?: unknown }).paid;
    expect((await get()).status).toBe(404);
  });

  it('recovers after the facilitator was down', async () => {
    const { get, facilitator } = setup(() => record);
    facilitator.getSupported.mockRejectedValue(new Error('down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await get()).status).toBe(503);
    facilitator.getSupported.mockResolvedValue({
      kinds: [{ x402Version: 2, scheme: 'exact', network: 'stellar:testnet', extra: { areFeesSponsored: true } }],
      extensions: [],
      signers: {},
    });
    expect((await get()).status).toBe(402);
  });
});
