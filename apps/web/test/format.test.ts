import { describe, expect, it } from 'vitest';
import { amount, atMost, money, parseAmount, short } from '../src/lib/format';

describe('amounts', () => {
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
  });
  it('shortens identifiers only when that helps', () => {
    expect(short('CBRZP7DYFEQTPONP')).toBe('CBRZP7…PONP');
    expect(short('short')).toBe('short');
  });
});
