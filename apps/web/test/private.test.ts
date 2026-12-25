import { hiddenBuyerRef, toHex, identifierHash } from '@pledge/sdk';
import { describe, expect, it } from 'vitest';
import { buyerFrom, buyerLink, holds, isBuyer, isHidden } from '../src/lib/private';

const secret = new Uint8Array(32).fill(7);
const id = '00AAAAA0000A1Z5';
const ref = toHex(hiddenBuyerRef(secret, id));
const key = 'ab'.repeat(32);

describe('a hidden buyer', () => {
  it('is known by its reference', () => {
    expect(isHidden(ref)).toBe(true);
    expect(isHidden(toHex(identifierHash(secret, id)))).toBe(false);
    for (const none of [null, '', '0', 'zz'.repeat(32)]) expect(isHidden(none)).toBe(false);
  });
  it('is shown by the tax number and the secret together', () => {
    expect(isBuyer(ref, { id, secret: toHex(secret) })).toBe(true);
    expect(isBuyer(ref, { id: '00AAAAA0000A1Z6', secret: toHex(secret) })).toBe(false);
    expect(isBuyer(ref, { id, secret: toHex(secret).replace(/^07/, '08') })).toBe(false);
    for (const bad of ['', '07', 'not hex', toHex(secret).slice(2)]) expect(isBuyer(ref, { id, secret: bad })).toBe(false);
  });
  it('travels in the part of a link that no server sees', () => {
    const link = new URL(buyerLink('https://example.test', key, { id, secret: toHex(secret) }));
    expect(link.pathname + link.search).toBe(`/explorer?key=${key}`);
    expect(buyerFrom(link.hash)).toEqual({ id, secret: toHex(secret) });
    expect(buyerFrom('')).toBeUndefined();
    expect(buyerFrom('#buyer=x')).toBeUndefined();
  });
});

describe('the search of a transaction', () => {
  const bytes = new Uint8Array([1, 2, 1, 2, 3, 9]);
  it('finds a value wherever it stands, also after a false start', () => {
    for (const value of [[1], [9], [1, 2, 3], [3, 9], [...bytes]]) expect(holds(bytes, new Uint8Array(value)), String(value)).toBe(true);
  });
  it('does not find what is not there, what runs over the end, or nothing', () => {
    for (const value of [[4], [2, 2], [3, 9, 9], [...bytes, 1], []]) expect(holds(bytes, new Uint8Array(value)), String(value)).toBe(false);
  });
});
