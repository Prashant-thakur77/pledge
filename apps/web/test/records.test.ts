import { describe, expect, it } from 'vitest';
import { inOrder, type TimelineEvent } from '../src/lib/records';

const event = (id: string, type: string, tx: string): TimelineEvent => ({
  id,
  type,
  tx,
  ledger: 1,
  at: '2026-12-24T00:00:00Z',
  data: {},
});
const types = (events: TimelineEvent[]) => inOrder(events).map((e) => e.type);

describe('the history of an invoice', () => {
  it('shows a payment before the closing that it caused', () => {
    expect(types([event('1', 'pledged', 'a'), event('2', 'closed', 'b'), event('3', 'paid', 'b')])).toEqual([
      'pledged',
      'paid',
      'closed',
    ]);
  });
  it('leaves every other order alone', () => {
    const events = [event('1', 'paid', 'a'), event('2', 'closed', 'b'), event('3', 'paid', 'c')];
    expect(inOrder(events)).toEqual(events);
    expect(inOrder([])).toEqual([]);
  });
});
