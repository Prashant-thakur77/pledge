// Reads invoice documents the way the contract does, so that a page can show
// what will be registered before anything is signed. These previews check
// structure only: the signature is checked by the contract.
import { Address } from '@stellar/stellar-sdk';
import { concat, fromBase64Url, sha256, utf8 } from './bytes.ts';

export class DocumentError extends Error {
  override name = 'DocumentError';
  /** The document is sound, but of a kind that the registry does not take. */
  readonly unsupported: boolean;
  constructor(message: string, { unsupported = false, ...options }: ErrorOptions & { unsupported?: boolean } = {}) {
    super(message, options);
    this.unsupported = unsupported;
  }
}

export interface IndiaInvoice {
  kid: string;
  issuer: string;
  sellerGstin: string;
  buyerGstin: string;
  documentNumber: string;
  irn: string;
  /** In paise. */
  face: bigint;
  /** Unix seconds. */
  issued: number;
  key: Uint8Array;
}

const IST_OFFSET = 5.5 * 3600;
const FIELDS = ['SellerGstin', 'BuyerGstin', 'DocTyp', 'TotInvVal', 'Irn', 'IrnDt'];

/** Parses the signed QR code of an Indian e-invoice. */
export function parseIndiaQr(token: string): IndiaInvoice {
  const parts = token.trim().split('.');
  if (parts.length !== 3) throw new DocumentError('A signed QR code has three parts separated by dots.');
  const json = (part: string) => {
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fromBase64Url(part)));
    } catch {
      throw new DocumentError('The QR text is damaged or incomplete.');
    }
  };
  const header = json(parts[0]!);
  const payload = json(parts[1]!);
  if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || typeof payload?.data !== 'string') {
    throw new DocumentError('This is not a signed e-invoice QR code.');
  }
  const inside: string = payload.data;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(inside);
  } catch {
    throw new DocumentError('The invoice inside the QR code is damaged.');
  }
  // The contract takes only a flat list in which each of these stands once.
  const once = (name: string) => inside.match(new RegExp(`"${name}"\\s*:`, 'g'))?.length === 1;
  if (!FIELDS.every(once) || Object.values(data).some((v) => v && typeof v === 'object')) {
    throw new DocumentError('The invoice inside the QR code is damaged.');
  }
  const text = (name: string): string => {
    const v = data[name];
    if (typeof v !== 'string') throw new DocumentError(`The QR code has no ${name}.`);
    return v;
  };
  if (text('DocTyp') !== 'INV')
    throw new DocumentError('Credit and debit notes cannot be financed.', { unsupported: true });
  if (text('SellerGstin').length !== 15)
    throw new DocumentError('The seller has no Indian tax number of its own.', { unsupported: true });
  const irn = text('Irn');
  if (!/^[0-9a-f]{64}$/.test(irn)) throw new DocumentError('The invoice reference number is malformed.');
  return {
    kid: header.kid,
    issuer: String(payload.iss),
    sellerGstin: text('SellerGstin'),
    buyerGstin: text('BuyerGstin'),
    documentNumber: text('DocNo'),
    irn,
    // As written, because reading it as a number would also take 1e3.
    face: minorUnits(/"TotInvVal"\s*:\s*"?([^",}\s]*)/.exec(inside)?.[1]),
    issued: indianTime(text('IrnDt')),
    key: indiaKey(irn),
  };
}

export const indiaKey = (irn: string): Uint8Array => sha256(utf8(`IN:${irn}`));

function minorUnits(value: unknown): bigint {
  const m = /^(\d+)(?:\.(\d{1,2})0*)?$/.exec(String(value));
  if (!m) throw new DocumentError('The invoice amount is malformed.');
  return BigInt(m[1]! + (m[2] ?? '').padEnd(2, '0'));
}

function indianTime(text: string): number {
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(text);
  const ms = m ? Date.parse(`${m[1]}T${m[2]}Z`) : NaN;
  // Some browsers turn 30 February or 24:00 into the next day.
  if (Number.isNaN(ms) || new Date(ms).toISOString() !== `${m![1]}T${m![2]}.000Z`)
    throw new DocumentError('The invoice date is malformed.');
  return ms / 1000 - IST_OFFSET;
}

export interface Chave {
  state: string;
  year: number;
  month: number;
  issuer: string;
  series: string;
  number: string;
  key: Uint8Array;
}

const STATES = new Set('11 12 13 14 15 16 17 21 22 23 24 25 26 27 28 29 31 32 33 35 41 42 43 50 51 52 53'.split(' '));

/** Parses a Brazilian NF-e access key. Spaces are ignored. */
export function parseChave(input: string): Chave {
  const c = input.replace(/\s/g, '');
  if (!/^\d{6}[\dA-Z]{12}\d{26}$/.test(c)) {
    throw new DocumentError('An access key has 44 digits. Only the company number in it may hold capital letters.');
  }
  const month = Number(c.slice(4, 6));
  if (!STATES.has(c.slice(0, 2))) throw new DocumentError('The access key has no valid state code.');
  if (month < 1 || month > 12) throw new DocumentError('The access key has no valid month.');
  if (c.slice(20, 22) !== '55') throw new DocumentError('This access key does not belong to an NF-e.');
  if (/^0+$/.test(c.slice(25, 34))) throw new DocumentError('The access key has no invoice number.');
  if (checkDigit(c.slice(0, 43)) !== Number(c[43])) {
    throw new DocumentError('The check digit is wrong. Compare the access key with the invoice.');
  }
  return {
    state: c.slice(0, 2),
    year: 2000 + Number(c.slice(2, 4)),
    month,
    issuer: c.slice(6, 20),
    series: c.slice(22, 25),
    number: c.slice(25, 34),
    key: brazilKey(c),
  };
}

export const brazilKey = (chave: string): Uint8Array => sha256(utf8(`BR:${chave}`));

/** Modulo 11 with weights 2 to 9, repeating from the right. A letter is worth its ASCII code less 48. */
export function checkDigit(digits: string): number {
  let sum = 0;
  for (let i = digits.length - 1, w = 2; i >= 0; i--, w = w === 9 ? 2 : w + 1) {
    sum += (digits.charCodeAt(i) - 48) * w;
  }
  return sum % 11 < 2 ? 0 : 11 - (sum % 11);
}

const addressXdr = (address: string): Uint8Array => new Uint8Array(Address.fromString(address).toScVal().toXDR());

export const ackKey = (buyer: string, invoiceRef: Uint8Array): Uint8Array =>
  sha256(utf8('ACK:'), addressXdr(buyer), invoiceRef);

export const unverifiedKey = (seller: string, commitment: Uint8Array): Uint8Array =>
  sha256(utf8('U:'), addressXdr(seller), commitment);

/** The `buyer_ref` of an invoice acknowledged by an account. */
export const accountRef = (account: string): Uint8Array => sha256(utf8('ACCOUNT:'), addressXdr(account));

/** The stored form of a tax identifier. */
export const identifierHash = (salt: Uint8Array, id: string): Uint8Array => sha256(concat(salt, utf8(id)));

/**
 * False if a `buyer_ref` belongs to a buyer that nobody can look up: a foreign
 * one, or one that a private registration hides. Such a reference starts with
 * eight zero bytes and is different for every invoice.
 */
export const namesBuyer = (ref: Uint8Array): boolean => ref.subarray(0, 8).some((b) => b !== 0);

/**
 * The `buyer_ref` of a private registration. With the secret, the seller can
 * show a financier who the buyer is, and the financier can check it here.
 */
export function hiddenBuyerRef(secret: Uint8Array, id: string): Uint8Array {
  return identifierHash(secret, id).fill(0, 0, 8);
}
