/** The cover pool's price, in the same integer steps as `rate_bps` and `price` in contracts/cover. */

export interface RateRules {
  cover_bps: number;
  base_rate_bps: number;
  min_rate_bps: number;
  max_rate_bps: number;
  on_time_credit_bps: number;
  late_charge_bps: number;
}
export interface Record {
  paid_by_due: number;
  overdue: number;
}

const MAX_BPS = 10_000n;

/** The rate falls by the credit for each invoice paid by its due date and rises by the charge for each one seen overdue. Disputes do not count: the pool pays nothing on them. While an overdue invoice is still unpaid the pool sells no cover on that buyer, whatever the rate. */
export const rateBps = (r: RateRules, h: Record): number =>
  Math.min(r.max_rate_bps, Math.max(r.min_rate_bps, rawRate(r, h)));
const rawRate = (r: RateRules, h: Record) =>
  r.base_rate_bps + h.overdue * r.late_charge_bps - h.paid_by_due * r.on_time_credit_bps;

/** Cover on the part of the advance that has not come back, and its premium rounded up so the pool never undercharges. Amounts in the token's smallest unit. */
export function price(r: RateRules, advance: bigint, paid: bigint, h: Record) {
  const rate = rateBps(r, h);
  const covered = ((advance - paid) * BigInt(r.cover_bps)) / MAX_BPS;
  const premium = (covered * BigInt(rate) + MAX_BPS - 1n) / MAX_BPS;
  return { rate, covered, premium, raw: rawRate(r, h) };
}

/** Writes an amount of 7 implied decimals with every digit it has, and no trailing zeros. */
export function exact(units: bigint): string {
  const digits = units.toString().padStart(8, '0');
  const whole = digits.slice(0, -7).replace(/\B(?=(\d{3})+$)/g, ',');
  const frac = digits.slice(-7).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

export const bps = (n: number) => `${(n / 100).toFixed(2)}%`;
/** A change in the rate, in percentage points: 50 is "0.5 points". */
export const points = (n: number) => `${n / 100} ${n === 100 ? 'point' : 'points'}`;
