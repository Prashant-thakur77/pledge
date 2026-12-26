import { concat, fromHex, hiddenBuyerRef, toHex, identifierHash, utf8 } from '@pledge/sdk';
import { StrKey } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { buyerFrom, buyerLink, forms, holds, isBuyer, isHidden } from '../src/lib/private';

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
    for (const bad of ['', '07', 'not hex', toHex(secret).slice(2)])
      expect(isBuyer(ref, { id, secret: bad })).toBe(false);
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
    for (const value of [[1], [9], [1, 2, 3], [3, 9], [...bytes]])
      expect(holds(bytes, new Uint8Array(value)), String(value)).toBe(true);
  });
  it('does not find what is not there, what runs over the end, or nothing', () => {
    for (const value of [[4], [2, 2], [3, 9, 9], [...bytes, 1], []])
      expect(holds(bytes, new Uint8Array(value)), String(value)).toBe(false);
  });
});

it('finds what a visitor types, however they write it', () => {
  const account = StrKey.encodeEd25519PublicKey(secret as Buffer);
  const ledger = concat(
    utf8('total 1897.62, tax 567.5, freight 140, number AB-1'),
    fromHex(key),
    new Uint8Array(StrKey.decodeEd25519PublicKey(account)),
  );
  const found = (words: string) => forms(words).some((bytes) => holds(ledger, bytes));
  // An invoice writes 567.50 as 567.5, and people write it out.
  const amounts = ['1897.62', '1,897.62 INR', ' 1897.62 inr ', '567.50', '567.50 INR', '140.00'];
  for (const there of [...amounts, 'AB-1', key, key.toUpperCase(), account])
    expect([there, found(there)]).toEqual([there, true]);
  // Two digits stand in every transaction by chance, so they say nothing about an amount.
  for (const absent of ['1897.63 INR', '40.00', '00AAAAA0000A1Z5', 'cd'.repeat(32), 'number 9'])
    expect([absent, found(absent)]).toEqual([absent, false]);
});
