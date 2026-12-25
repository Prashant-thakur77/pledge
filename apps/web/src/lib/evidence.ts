'use client';
// What a seller can register by themselves: how each kind of document reads, and what the register is given as proof.
import { type Evidence, parseChave, parseIndiaQr, sha256, unverifiedKey, utf8 } from '@pledge/sdk';
import { dayInIndia, money, parseAmount } from './format';

export type DocumentKind = 'IN' | 'BR' | 'NONE';
export const CURRENCY: Record<DocumentKind, string> = { IN: 'INR', BR: 'BRL', NONE: 'USD' };

export interface Reading {
  /** The seller's tax number, which has to be linked to the account first. */
  id?: string;
  buyer?: string;
  face?: bigint;
  key?: Uint8Array;
  /** Signed with the TEST key. */
  test?: boolean;
  facts: [name: string, value: string][];
}

/** Reads what was typed or scanned. Throws a sentence for the reader if it is no such document. */
export function readDocument(kind: DocumentKind, text: string, face: string): Reading {
  if (kind === 'IN') {
    const i = parseIndiaQr(text);
    const test = i.issuer === 'TEST';
    return {
      id: i.sellerGstin,
      buyer: i.buyerGstin,
      face: i.face,
      key: i.key,
      test,
      facts: [
        ['Seller', i.sellerGstin],
        ['Buyer', i.buyerGstin],
        ['Number', i.documentNumber],
        ['Issued', dayInIndia(i.issued)],
        ['Amount', money(i.face, 'INR')],
        ['Signed by', test ? 'TEST key, not a government' : i.issuer],
      ],
    };
  }
  if (kind === 'BR') {
    const c = parseChave(text);
    return {
      id: c.issuer,
      face: parseAmount(face, 2),
      key: c.key,
      facts: [
        ['Issuer', c.issuer],
        ['Number', c.number],
        ['Issued', `${String(c.month).padStart(2, '0')}/${c.year}`],
      ],
    };
  }
  return { face: parseAmount(face, 2), facts: [] };
}

/** The proof that the register gets for a document whose buyer is not hidden, and the key it will have. The same `secret` gives the same key. */
export function evidenceOf(
  kind: DocumentKind,
  { text, reading, seller, secret }: { text: string; reading: Reading; seller: string; secret: Uint8Array },
): { evidence: Evidence; key: Uint8Array } {
  if (kind === 'IN') return { evidence: { tag: 'IndiaQr', values: [utf8(text.trim())] }, key: reading.key! };
  const claim = { buyer_ref: crypto.getRandomValues(new Uint8Array(32)), face: reading.face! };
  if (kind === 'BR')
    return {
      evidence: { tag: 'BrazilNfe', values: [{ chave: utf8(text.replace(/\s/g, '')), ...claim }] },
      key: reading.key!,
    };
  const commitment = sha256(secret, utf8(text.trim()));
  return {
    evidence: { tag: 'Unverified', values: [{ commitment, currency: CURRENCY.NONE, ...claim }] },
    key: unverifiedKey(seller, commitment),
  };
}
