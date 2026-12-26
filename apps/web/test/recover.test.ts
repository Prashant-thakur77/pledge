import { CallError } from '@pledge/wallet';
import { xdr } from '@stellar/stellar-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvoiceRecord } from '../src/lib/contract';
import { earlier, lookFirst, onceMore, paymentBy, seenThrough } from '../src/lib/recover';
import type { Session } from '../src/lib/session';

afterEach(() => vi.unstubAllGlobals());

it('takes a step for done when an earlier try went through without an answer, and only then', async () => {
  const refused = async () => {
    throw new CallError('This invoice is already in the register.', 1);
  };
  expect(await onceMore(1, async () => ({ value: 'mine', hash: 'cd' }), refused)).toEqual({
    value: 'mine',
    hash: 'cd',
  });
  await expect(onceMore(1, async () => undefined, refused)).rejects.toThrow('already in the register');
  const look = vi.fn(async () => ({ value: 'mine' }));
  await expect(onceMore(2, look, refused)).rejects.toThrow('already in the register');
  await expect(
    onceMore(1, look, async () => {
      throw new Error('offline');
    }),
  ).rejects.toThrow('offline');
  expect(await onceMore(1, look, async () => ({ value: 'new', hash: 'ab' }))).toEqual({ value: 'new', hash: 'ab' });
  expect(look).not.toHaveBeenCalled();
});

it('finds the call of an earlier try in the history of the invoice, even if the history is late', async () => {
  let asked = 0;
  const events = [
    { type: 'registered', tx: 'aa' },
    { type: 'paid', tx: 'bb' },
    { type: 'paid', tx: 'cc' },
    { type: 'closed', tx: 'cc' },
  ];
  vi.stubGlobal('fetch', async (path: string) => {
    expect(path).toBe(`/api/records/${'07'.repeat(32)}`);
    return Response.json({ events: asked++ ? events : events.slice(0, 1) });
  });
  const getTransaction = vi.fn(async () => ({ status: 'SUCCESS', returnValue: xdr.ScVal.scvU32(9) }));
  const s = { net: { server: { getTransaction } } } as unknown as Session;
  expect(await earlier(s, new Uint8Array(32).fill(7), 'paid')).toEqual({ hash: 'cc', value: 9 });
  expect(getTransaction.mock.calls).toEqual([['cc']]);
  expect(asked).toBe(2);
});

it("tells a payer's own payment from one that somebody else made meanwhile", async () => {
  const paid = (tx: string, payer: string, amount: number, total: number) => ({
    type: 'paid',
    tx,
    data: { payer, amount: String(amount), total_paid: String(total) },
  });
  const old = paid('aa', 'ME', 5, 5);
  const other = paid('bb', 'OTHER', 3, 8);
  const own = paid('cc', 'ME', 2, 10);
  let events = [old, other, own];
  vi.stubGlobal('fetch', async () => Response.json({ events }));
  expect(await paymentBy('07', 'ME', 5n, 10n)).toEqual({ hash: 'cc', value: 2n });
  events = [old, other];
  expect(await paymentBy('07', 'ME', 5n, 8n)).toBeUndefined();

  // The ledger shows more than the history does. The missing payment may be the visitor's.
  vi.useFakeTimers();
  const unknown = expect(paymentBy('07', 'ME', 5n, 10n)).rejects.toThrow('has not said who yet');
  await vi.runAllTimersAsync();
  await unknown;
  vi.useRealTimers();
});

describe('a step after which the invoice leaves its list', () => {
  const KEY = '07'.repeat(32);
  const step = { shown: (r: InvoiceRecord) => r.owner === 'NEW', event: 'transferred' };
  const lost = () => Promise.reject(new TypeError('Failed to fetch'));
  let owner = 'ME';
  const record = vi.fn(async () => ({ result: { owner } }));
  const s = {
    registry: { record },
    net: { server: { getTransaction: async () => ({ status: 'SUCCESS', returnValue: xdr.ScVal.scvVoid() }) } },
  } as unknown as Session;
  beforeEach(() => {
    owner = 'ME';
    record.mockClear();
    vi.useFakeTimers();
    vi.stubGlobal('fetch', async () => Response.json({ events: [{ type: 'transferred', tx: 'ab' }] }));
  });
  afterEach(() => vi.useRealTimers());

  it('is done once the register shows it, although no answer came', async () => {
    // The transaction reaches the ledger while the page looks for it.
    setTimeout(() => (owner = 'NEW'), 5_000);
    const done = expect(seenThrough(s, KEY, step, lost)).resolves.toEqual({ hash: 'ab', value: null });
    await vi.runAllTimersAsync();
    await done;
    expect(record.mock.calls.length).toBeGreaterThan(1);
  });

  it('is done when a second press is refused because the first one went through', async () => {
    const refused = () => Promise.reject(new CallError('Only the invoice owner can do this.', 10));
    owner = 'NEW';
    expect(await seenThrough(s, KEY, step, refused)).toEqual({ hash: 'ab', value: null });
    // Somebody else owns it for another reason: the refusal stands, and nobody waits for it.
    owner = 'OTHER';
    record.mockClear();
    await expect(seenThrough(s, KEY, step, refused)).rejects.toThrow('Only the invoice owner');
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('is not done when it never left, or when the visitor said no', async () => {
    const never = expect(seenThrough(s, KEY, step, lost)).rejects.toThrow('Failed to fetch');
    await vi.runAllTimersAsync();
    await never;
    record.mockClear();
    const no = () => Promise.reject(new Error('The user rejected the request'));
    await expect(seenThrough(s, KEY, step, no)).rejects.toThrow('rejected');
    expect(record).not.toHaveBeenCalled();
  });
});

it('asks a visitor to look first when money may have gone without an answer', async () => {
  await expect(lookFirst(Promise.reject(new TypeError('Failed to fetch')))).rejects.toThrow('Look at your balance');
  await expect(
    lookFirst(Promise.reject(new CallError('The network has not confirmed this call yet. It may still go through.'))),
  ).rejects.toThrow('Look at your balance');
  await expect(
    lookFirst(Promise.reject(new CallError('Enter an amount above zero.', undefined, true))),
  ).rejects.toThrow('Enter an amount');
  expect(await lookFirst(Promise.resolve(7))).toBe(7);
});
