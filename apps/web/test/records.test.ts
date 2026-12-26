import { describe, expect, it } from 'vitest';
import { inOrder, isLate, type Row, type TimelineEvent } from '../src/lib/records';
import { newer } from '../src/lib/recent';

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

it('calls an invoice late when a financier could still lose money on it', () => {
  const past = Math.floor(Date.now() / 1000) - 60;
  const row = { status: 0, offered: 1, due: past };
  expect(isLate(row)).toBe(true);
  expect(isLate({ ...row, status: 1, offered: 0 })).toBe(true);
  // Not on offer, paid in full, without a date, or not due yet.
  expect(isLate({ ...row, offered: 0 })).toBe(false);
  expect(isLate({ ...row, status: 3, offered: 0 })).toBe(false);
  expect(isLate({ ...row, due: null })).toBe(false);
  expect(isLate({ ...row, due: past + 120 })).toBe(false);
});

describe('newer', () => {
  const row = (status: number, owner: string | null, paid = '0') => ({ status, owner, paid }) as Row;
  it('keeps what the contract said until the index has seen a later step', () => {
    const taken = row(1, 'GA');
    expect(newer(taken, undefined)).toBe(taken);
    // The index still lists it as on offer.
    expect(newer(taken, row(0, null))).toBe(taken);
    // Read while it was free, and sold to somebody else since.
    const sold = row(1, 'GB');
    expect(newer(row(0, null), sold)).toBe(sold);
  });
  it('does not take a second part payment back', () => {
    const second = row(2, 'GA', '20');
    expect(newer(second, row(2, 'GA', '10'))).toBe(second);
    const third = row(2, 'GA', '30');
    expect(newer(second, third)).toBe(third);
  });
  it('does not guess how the financier pays, which only the index knows', () => {
    const read = { ...row(2, 'GA', '20'), external: null };
    const listed = { ...row(1, 'GA'), external: 1 };
    expect(newer(read, listed)).toEqual({ ...read, external: 1 });
    // Said of the financier before.
    expect(newer(read, { ...listed, owner: 'GB' }).external).toBeNull();
  });
});
