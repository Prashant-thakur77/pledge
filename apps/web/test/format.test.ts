import { afterEach, describe, expect, it, vi } from 'vitest';
import { amount, atMost, day, money, parseAmount, short, thousandths, tidy } from '../src/lib/format';

describe('amounts', () => {
  it('writes thousandths that add up as the reader adds them', () => {
    const paid = 36_629_876n;
    expect(amount(thousandths(paid), 7, 3)).toBe('3.662');
    expect(amount(thousandths(paid) * 2n, 7, 3)).toBe('7.324');
  });

  it('never shows more than there is', () => {
    expect(amount(79_999_999n)).toBe('8.00');
    expect(atMost(79_999_999n)).toBe('7.99');
    // 25.00 less an advance of 8.1053976.
    expect([amount(81_053_976n), amount(168_946_024n)]).toEqual(['8.11', '16.89']);
    expect(amount('123456', 2)).toBe('1,234.56');
    expect(amount('12345678900000')).toBe('1,234,567.89');
    expect(amount(5n)).toBe('0.00');
    expect(money('89762', 'INR')).toBe('897.62 INR');
  });
  it('proposes an amount that reads the same everywhere, and stays close to the most that is allowed', () => {
    const most = 69_577_464n;
    expect(tidy(most)).toBe(69_500_000n);
    expect([amount(tidy(most)), atMost(tidy(most)), atMost(most)]).toEqual(['6.95', '6.95', '6.95']);
    // Half a percent below the most may be under what the seller asks for, so a small amount stays as it is.
    for (const small of [1_099_999n, 99_999n, 12_345n]) expect(tidy(small)).toBe(small);
    for (let units = 1n; units < 400_000_000n; units = units * 3n + 7n)
      expect(tidy(units) * 1000n, String(units)).toBeGreaterThanOrEqual(units * 995n);
  });
  it('reads what people type, exactly', () => {
    expect(parseAmount('1,234.5', 7)).toBe(12_345_000_000n);
    expect(parseAmount('0.0000001', 7)).toBe(1n);
    for (const bad of ['', '0', '-1', '1.23456789', 'abc', '1e5', '1.2.3']) expect(parseAmount(bad, 7)).toBeUndefined();
    // Many phones have no other key than a comma for this.
    for (const [text, units] of [
      ['2,5', 25_000_000n],
      ['64,80', 648_000_000n],
      ['0,125', 1_250_000n],
      ['1,2345', 12_345_000n],
      ['1234,567', 12_345_670_000n],
    ] as const)
      expect(parseAmount(text, 7), text).toBe(units);
    // Between groups of three digits it is none.
    expect(parseAmount('2,500', 7)).toBe(25_000_000_000n);
    expect(parseAmount(' 1,234,567 ', 7)).toBe(12_345_670_000_000n);
    for (const unclear of ['1,234,5', ',5', '5,', '1.234,56', '2,555'])
      expect(parseAmount(unclear, 2), unclear).toBe(unclear === '2,555' ? 255_500n : undefined);
  });
  it('writes a day, and never fails on one that no calendar has', () => {
    expect(day(1_800_000_000)).toBe('15 Jan 2027');
    for (const none of [0, 8_640_000_000_001, 2n ** 64n - 1n]) expect(day(none)).toBe('Not stated');
  });
  it('shortens identifiers only when that helps', () => {
    expect(short('CBRZP7DYFEQTPONP')).toBe('CBRZP7…PONP');
    expect(short('short')).toBe('short');
  });
});

describe('the date on an Indian invoice', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  it.each(['America/New_York', 'UTC', 'Asia/Tokyo'])('is the day in India for a reader in %s', async (zone) => {
    vi.stubEnv('TZ', zone);
    vi.resetModules();
    const { dayInIndia } = await import('../src/lib/format');
    // Signed on 20 December at 03:30 in India.
    expect(dayInIndia(Date.UTC(2026, 11, 19, 22) / 1000)).toBe('20 Dec 2026');
  });
});
