import { Jurisdiction, Level, Status } from '@pledge/sdk';

/** Writes an amount of `decimals` implied decimals, rounded so that the parts of a sum still add up. */
export function amount(units: bigint | string, decimals = 7, places = 2): string {
  const n = BigInt(units);
  const half = decimals > places ? 5n * 10n ** BigInt(decimals - places - 1) : 0n;
  const digits = ((n < 0n ? -n : n) + half).toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, -decimals).replace(/\B(?=(\d{3})+$)/g, ',');
  return `${n < 0n ? '−' : ''}${whole}.${digits.slice(-decimals).slice(0, places).padEnd(places, '0')}`;
}
/** Cuts an amount to thousandths, so that amounts written with three decimals add up as the reader adds them. */
export const thousandths = (units: bigint) => units - (units % 10_000n);
/** Writes a limit in hundredths, cut off so that the written number itself is allowed. */
export const atMost = (units: bigint | string) => amount((BigInt(units) / 100_000n) * 100_000n);
/** Writes a price to pay, rounded up so that nobody is charged more than they read. Below one unit in ten-thousandths, so that the reader can check the rate. */
export function cost(units: bigint | string): string {
  const n = BigInt(units);
  const [step, places] = n > 0n && n < 10_000_000n ? [1_000n, 4] : [100_000n, 2];
  return amount(((n + step - 1n) / step) * step, 7, places);
}
/** Cuts an amount to whole hundredths where that takes off less than a quarter of a percent, so that what people read is what they pay. */
export const tidy = (units: bigint) => ((units % 100_000n) * 400n <= units ? units - (units % 100_000n) : units);
export const money = (units: bigint | string, currency: string) => `${amount(units, 2)} ${currency}`;
export const count = (n: number) => n.toLocaleString('en-US');

/** Reads "12.5" as units, or nothing if it is not a positive amount. */
export function parseAmount(text: string, decimals: number): bigint | undefined {
  // A comma between groups of three digits is skipped. Any other single comma is a decimal point: many phones offer no other key.
  const plain = text
    .trim()
    .replace(/^[1-9]\d{0,2}(?:,\d{3})+(?=\.|$)/, (whole) => whole.replace(/,/g, ''))
    .replace(/^(\d+),(\d+)$/, '$1.$2');
  const m = /^(\d{1,12})(?:\.(\d*))?$/.exec(plain);
  if (!m || (m[2] ?? '').length > decimals) return undefined;
  const n = BigInt(m[1]! + (m[2] ?? '').padEnd(decimals, '0'));
  return n > 0n ? n : undefined;
}

/** Shortens contract ids, account ids and 64-digit hashes inside running text. */
export const trimIds = (t: string) => t.replace(/\b([CG][A-Z2-7]{55}|[0-9a-f]{64})\b/g, (m) => `${m.slice(0, 8)}…`);
/** The recorded runs say "Factor"; this site says "Financier" for the same part. */
export const financier = (t: string) =>
  t.replace(/\bFactor (?=[AB]\b)/g, 'Financier ').replace(/^A factor\b/, 'A financier');
export const short = (id: string, n = 6) => (id.length > 2 * n + 1 ? `${id.slice(0, n)}…${id.slice(-4)}` : id);

export const LEVELS: Record<number, { name: string; plain: string }> = {
  [Level.GovSigned]: {
    name: 'Government signed',
    plain: 'The tax authority’s signature covers both parties and the amount.',
  },
  [Level.IssuerSigned]: {
    name: 'Valid document number',
    plain: 'The access key is genuine in form and belongs to this seller. The amount is the seller’s word.',
  },
  [Level.BuyerAcked]: { name: 'Buyer confirmed', plain: 'The buyer signed for the debt.' },
  [Level.Unverified]: { name: 'Unverified', plain: 'Only the seller’s word. It counts towards a public total.' },
};
export const STATUSES: Record<number, string> = {
  [Status.Registered]: 'Free',
  [Status.Pledged]: 'Financed',
  [Status.PartiallyPaid]: 'Part paid',
  [Status.Paid]: 'Paid',
  [Status.Disputed]: 'Disputed',
  [Status.Released]: 'Closed by financier',
  [Status.Cancelled]: 'Cancelled',
};
export const DISPUTED =
  'The buyer disputes this invoice. Nobody can pay, sell or close it until the arbiter decides. After 30 days without a decision, anyone can put it back to where it was.';
export const COUNTRIES: Record<number, string> = {
  [Jurisdiction.India]: 'India',
  [Jurisdiction.Brazil]: 'Brazil',
  [Jurisdiction.Any]: 'Any country',
};

const date = { day: 'numeric', month: 'short', year: 'numeric' } as const;
const dateFormat = new Intl.DateTimeFormat('en-GB', date);
const indianDate = new Intl.DateTimeFormat('en-GB', { ...date, timeZone: 'Asia/Kolkata' });
const timeFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
/** The contract takes any due date up to 2^64 seconds, which is more than a calendar has. */
const written = (seconds: number | bigint, format: Intl.DateTimeFormat) => {
  const at = new Date(Number(seconds) * 1000);
  return Number(seconds) && !Number.isNaN(at.getTime()) ? format.format(at) : 'Not stated';
};
export const day = (seconds: number | bigint) => written(seconds, dateFormat);
/** The date printed on an invoice, which is the day it was where it was signed and not where it is read. */
export const dayInIndia = (seconds: number | bigint) => written(seconds, indianDate);
export const moment = (iso: string) => timeFormat.format(new Date(iso));
