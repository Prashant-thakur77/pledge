import { Status } from '@pledge/sdk';
import { describe, expect, it } from 'vitest';
import { type Event, type RpcEvent, fold, plain, readEvent } from '../src/fold.ts';

const key = 'ab'.repeat(32);
let next = 0;
const event = (type: string, data: Event['data']): Event => ({
  id: String(next++).padStart(10, '0'),
  type,
  key,
  tx: 't',
  ledger: 1,
  at: '2026-01-01T00:00:00Z',
  data,
});
const registered = () =>
  event('registered', { seller: 'S', level: 1, jurisdiction: 2, face: '1000', currency: 'USD', test_key: false });
const pledged = () => event('pledged', { owner: 'A', token: 'T', advance: '700', owed: '1000', external: false });
const paid = (total: string) => event('paid', { owner: 'A', payer: 'B', amount: '1', total_paid: total });

describe('fold', () => {
  it('follows an invoice from registration to payment', () => {
    const events = [registered(), event('asked', { open: true })];
    expect(fold(events)).toMatchObject({ status: Status.Registered, offered: 1, owner: null });
    events.push(pledged());
    expect(fold(events)).toMatchObject({
      status: Status.Pledged,
      offered: 0,
      owner: 'A',
      advance: '700',
      owed: '1000',
    });
    events.push(paid('400'), event('transferred', { from: 'A', to: 'C' }));
    expect(fold(events)).toMatchObject({ status: Status.PartiallyPaid, paid: '400', owner: 'C' });
    // The contract reports the closing before the payment that caused it.
    events.push(event('closed', { status: Status.Paid }), paid('1000'));
    expect(fold(events)).toMatchObject({ status: Status.Paid, paid: '1000' });
  });

  it('puts a contested invoice back where the arbiter says', () => {
    const events = [registered(), pledged(), event('contested', { buyer: 'B', reason: 'goods' })];
    expect(fold(events)?.status).toBe(Status.Disputed);
    events.push(event('resolved', { status: Status.Pledged }));
    expect(fold(events)).toMatchObject({ status: Status.Pledged, owner: 'A' });
  });

  it('does not invent an invoice whose registration it never saw', () => {
    expect(fold([pledged()])).toBeUndefined();
  });
});

describe('readEvent', () => {
  const raw: RpcEvent = {
    id: '1-0',
    ledger: 5,
    ledgerClosedAt: 'now',
    txHash: 'h',
    topicJson: [{ symbol: 'pledged' }, { bytes: key }, { address: 'GA' }],
    valueJson: {
      map: [
        { key: { symbol: 'advance' }, val: { i128: '170141183460469231731687303715884105727' } },
        { key: { symbol: 'external' }, val: { bool: true } },
      ],
    },
  };
  it('names the topics and keeps large amounts exact', () => {
    expect(readEvent(raw)).toEqual({
      id: '1-0',
      type: 'pledged',
      key,
      tx: 'h',
      ledger: 5,
      at: 'now',
      data: { owner: 'GA', advance: '170141183460469231731687303715884105727', external: true },
    });
  });
  it('skips events of other contracts and versions', () => {
    expect(readEvent({ ...raw, topicJson: [{ symbol: 'mint' }] })).toBeUndefined();
  });
  it('reads empty and nested values', () => {
    expect(plain('void')).toBeNull();
    expect(plain({ vec: [{ u32: 1 }, { map: [{ key: { symbol: 'a' }, val: { u64: 2 } }] }] })).toEqual([1, { a: '2' }]);
  });
});
