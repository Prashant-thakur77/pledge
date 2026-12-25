// What every route needs to read a request and to write an answer.
import { StrKey } from '@stellar/stellar-sdk';
import type { Context as HttpContext } from 'hono';

/** The visitor sent something that cannot be read. The message is for them; any other error is ours, and stays here. */
export class BadRequest extends Error {
  override name = 'BadRequest';
}

/** The body of a request, which must be a JSON object. */
export async function bodyOf(c: HttpContext): Promise<{ [name: string]: unknown }> {
  const body = await c.req.json().catch((e: Error) => {
    throw new BadRequest(e.message);
  });
  if (typeof body !== 'object' || body === null) throw new BadRequest('The body must be a JSON object.');
  return body as { [name: string]: unknown };
}

/** The key of an invoice, as this service writes it. */
export const KEY = /^[0-9a-f]{64}$/;
export const NO_KEY = { error: 'An invoice key has 64 hexadecimal characters.' };
export const keyIn = (c: HttpContext): string | undefined => {
  const key = (c.req.param('key') ?? '').toLowerCase();
  return KEY.test(key) ? key : undefined;
};

/** Whether this is the address of an account, or of a contract that acts as one. */
export const isAccount = (a: unknown): a is string =>
  typeof a === 'string' && (StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a));

/** Who a request is counted for. A home gets a whole block of IPv6 addresses, so those count by their first half. */
export function network(ip: string): string {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (v4 || !ip.includes(':')) return v4 ?? ip;
  const [head = '', tail] = ip.toLowerCase().split('::');
  const groups = (part = '') => part.split(':').filter(Boolean);
  const all =
    tail === undefined
      ? groups(head)
      : [
          ...groups(head),
          ...Array<string>(Math.max(8 - groups(head).length - groups(tail).length, 0)).fill('0'),
          ...groups(tail),
        ];
  return all
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':');
}

/** Lets work finish after the answer is sent. Only Workers have to be asked. */
export function afterwards(c: HttpContext, work: Promise<unknown>) {
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    // Node finishes it anyway.
  }
}

/** Lets a payment finish when the visitor leaves before the answer, so that it neither stops halfway nor holds up the next one. */
export function outlive<T>(c: HttpContext, work: Promise<T>): Promise<T> {
  afterwards(
    c,
    work.catch(() => undefined),
  );
  return work;
}

/** Contract values as JSON: big numbers as decimal text and bytes as hex. */
export function plain(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString('hex');
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  return value;
}
