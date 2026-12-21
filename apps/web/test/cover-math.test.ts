import { describe, expect, it } from 'vitest';
import { exact, points, price, rateBps } from '../src/lib/cover-math';
import { amount } from '../src/lib/format';
import { cover } from '../src/lib/results';

const r = cover.rules;
const none = { paid_by_due: 0, overdue: 0, disputed: 0 };

describe('the premium, worked out as the cover pool does', () => {
  it('gives the recorded testnet run its own numbers', () => {
    expect(rateBps(r, none)).toBe(cover.cover.new_buyer_rate_bps);
    const q = price(r, 99_900_000n, 0n, cover.history.after_first_payment);
    expect(q.rate).toBe(cover.cover.rate_bps);
    expect(q.covered).toBe(89_910_000n);
    expect(q.premium).toBe(2_247_750n);
    expect(amount(q.covered)).toBe(cover.cover.covered_usdc);
    expect(amount(q.premium)).toBe(cover.cover.premium_usdc);
  });
  it('keeps the rate between the floor and the ceiling', () => {
    expect(rateBps(r, { ...none, paid_by_due: 30 })).toBe(r.min_rate_bps);
    expect(rateBps(r, { ...none, overdue: 3, disputed: 2 })).toBe(r.max_rate_bps);
    expect(rateBps(r, { paid_by_due: 4, overdue: 1, disputed: 0 })).toBe(r.base_rate_bps - 4 * r.on_time_credit_bps + r.late_charge_bps);
  });
  it('covers only what is still owed, and never undercharges', () => {
    expect(price(r, 100_000_000n, 40_000_000n, none).covered).toBe(54_000_000n);
    expect(price(r, 2n, 0n, none)).toMatchObject({ covered: 1n, premium: 1n });
    expect(price(r, 1n, 0n, none)).toMatchObject({ covered: 0n, premium: 0n });
  });
  it('writes every unit it has', () => {
    expect(exact(2_247_750n)).toBe('0.224775');
    expect(exact(89_910_000n)).toBe('8.991');
    expect(exact(120_000_000_000n)).toBe('12,000');
    expect(exact(1n)).toBe('0.0000001');
  });
  it('says a change in the rate in points', () => {
    expect([points(50), points(100), points(400)]).toEqual(['0.5 points', '1 point', '4 points']);
  });
});
