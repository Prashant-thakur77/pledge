import { CallError } from '@pledge/wallet';
import { xdr } from '@stellar/stellar-sdk';
import { afterEach, expect, it, vi } from 'vitest';
import { earlier, onceMore, paymentBy } from '../src/lib/play';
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
