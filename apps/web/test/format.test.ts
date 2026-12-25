import { describe, expect, it } from 'vitest';
import { amount, atMost, day, money, parseAmount, short, thousandths } from '../src/lib/format';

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
  it('reads what people type, exactly', () => {
    expect(parseAmount('1,234.5', 7)).toBe(12_345_000_000n);
    expect(parseAmount('0.0000001', 7)).toBe(1n);
    for (const bad of ['', '0', '-1', '1.23456789', 'abc', '1e5', '1.2.3']) expect(parseAmount(bad, 7)).toBeUndefined();
    // With a decimal comma it could be read as ten or a hundred times as much.
    for (const unclear of ['2,5', '64,80', '1,2345', '1234,567', '1,234,5', ',5', '1.234,56']) expect(parseAmount(unclear, 7), unclear).toBeUndefined();
    expect(parseAmount(' 1,234,567 ', 7)).toBe(12_345_670_000_000n);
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
