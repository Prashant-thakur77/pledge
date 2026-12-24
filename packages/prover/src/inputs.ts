// Works out what the circuit is given for one QR code: the signed text as
// SHA-256 pads it, and the place of every field in it.
import {
  DocumentError, fromBase64Url, identifierHash, parseIndiaQr, utf8, type ProofClaim,
} from '@pledge/sdk';
import type { InputMap } from '@noir-lang/noir_js';

/** Sizes of the circuit, see circuits/private-invoice/src/main.nr. */
const SIGNED = 704;
const PAYLOAD = 560;
const TOTAL = 20;
const LIMBS = 18;
const LIMB_BITS = 120n;

export interface Secrets {
  /** Modulus of the government key that signed the QR code: `gov_key(kid)`. */
  modulus: Uint8Array;
  /** Hashed with the seller's tax number. The register's `id_salt`. */
  sellerSalt: Uint8Array;
  /** Hashed with the buyer's tax number. */
  buyerSalt: Uint8Array;
}

/** What the register is shown, without the proof, and what the circuit is given. */
export function circuitInputs(token: string, secrets: Secrets): { shown: Omit<ProofClaim, 'proof'>; inputs: InputMap } {
  const invoice = parseIndiaQr(token);
  const [header, payload, signature] = token.trim().split('.') as [string, string, string];
  const text = latin1(fromBase64Url(payload));

  const signed = new Uint8Array(SIGNED);
  const message = utf8(`${header}.${payload}`);
  const blocks = Math.ceil((message.length + 9) / 64);
  if (64 * blocks > SIGNED || payload.length > PAYLOAD) {
    throw new DocumentError('This QR code is too long to be registered privately.');
  }
  signed.set(message);
  signed[message.length] = 0x80;
  new DataView(signed.buffer).setUint32(64 * blocks - 4, 8 * message.length);

  // The invoice is JSON inside a JSON string, so its quotes are escaped.
  const position = (name: string) => {
    const at = text.indexOf(`\\"${name}\\":`);
    if (at < 0) throw new DocumentError(`This QR code is laid out in a way that cannot be registered privately.`);
    return at;
  };
  const total = /^\d[\d.]*(?=[,}])/.exec(text.slice(position('TotInvVal') + '\\"TotInvVal\\":'.length))?.[0];
  if (!total || total.length > TOTAL) {
    throw new DocumentError('The amount in this QR code is written in a way that cannot be registered privately.');
  }
  const issued = text.slice(position('IrnDt') + '\\"IrnDt\\":\\"'.length).slice(0, 19);

  const shown = {
    kid: utf8(invoice.kid),
    key: invoice.key,
    seller_ref: identifierHash(secrets.sellerSalt, invoice.sellerGstin),
    buyer_ref: identifierHash(secrets.buyerSalt, invoice.buyerGstin),
    total: utf8(total),
    issued: utf8(issued),
  };
  const modulus = number(secrets.modulus);
  return {
    shown,
    inputs: {
      modulus: limbs(modulus),
      key: halves(shown.key),
      seller_ref: halves(shown.seller_ref),
      buyer_ref: halves(shown.buyer_ref),
      total: hex(number(shown.total)),
      issued: hex(number(shown.issued)),
      // The quotient that the circuit's big-number library divides with.
      reduction: limbs((1n << (2n * 2048n + 6n)) / modulus),
      signature: bytes(fromBase64Url(signature)),
      signed: bytes(signed),
      blocks,
      dot: header.length,
      at: {
        seller: position('SellerGstin'),
        buyer: position('BuyerGstin'),
        buyer_len: invoice.buyerGstin.length,
        kind: position('DocTyp'),
        total: position('TotInvVal'),
        total_len: total.length,
        irn: position('Irn'),
        issued: position('IrnDt'),
      },
      seller_salt: bytes(secrets.sellerSalt),
      buyer_salt: bytes(secrets.buyerSalt),
    },
  };
}

const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');
const bytes = (b: Uint8Array) => Array.from(b);
const number = (b: Uint8Array) => b.reduce((n, c) => (n << 8n) | BigInt(c), 0n);
const hex = (n: bigint) => `0x${n.toString(16)}`;
const halves = (hash: Uint8Array) => [hex(number(hash.subarray(0, 16))), hex(number(hash.subarray(16)))];
const limbs = (n: bigint) =>
  Array.from({ length: LIMBS }, (_, i) => hex((n >> (LIMB_BITS * BigInt(i))) & ((1n << LIMB_BITS) - 1n)));
