// Registering an invoice without showing its buyer, and showing the buyer to one person later.
import { type Evidence, concat, fromHex, hiddenBuyerRef, namesBuyer, parseIndiaQr, toHex, utf8 } from '@pledge/sdk';
import { StrKey } from '@stellar/stellar-sdk';
import { kept } from './keep';
import { pause } from './recover';
import type { Session } from './session';

type Prove = (
  token: string,
  options: {
    modulus: Uint8Array;
    idSalt: Uint8Array;
    blind: Uint8Array;
    onStep?: (step: 'load' | 'solve' | 'prove') => void;
  },
) => Promise<Evidence>;

/** The first version of the register that takes a proof in place of the QR code. */
export const PROOF_VERSION = 3;

/** Proves in this browser that the government signed the QR code. The prover loads only now, because it is large. */
export async function provePrivately(
  s: Session,
  token: string,
  secret: Uint8Array,
  onStep: (text: string) => void,
): Promise<Evidence> {
  const { kid } = parseIndiaQr(token);
  const { result: key } = await s.registry.gov_key({ kid: utf8(kid) });
  if (!key) throw new Error('The register does not know the key that signed this invoice.');
  onStep('Loading the prover…');
  const { proveIndiaQr } = await (
    import(/* turbopackIgnore: true */ `${location.origin}/prover/index.js`) as Promise<{ proveIndiaQr: Prove }>
  ).catch(() => {
    throw new Error('The prover did not load. Check your connection and try again.');
  });
  try {
    return await proveIndiaQr(token.trim(), {
      modulus: new Uint8Array(key.modulus),
      idSalt: fromHex(s.config.id_salt),
      blind: secret,
      onStep: (step) => onStep(step === 'load' ? 'Loading the prover…' : 'Making the proof…'),
    });
  } catch (e) {
    // The prover was built apart from this page, so its errors are of another class with the same name.
    if (e instanceof Error && e.name === 'DocumentError') throw e;
    throw new Error(
      'This browser could not make the proof. The seller desk can register an invoice with its QR code instead, which shows all of it.',
      { cause: e },
    );
  }
}

export interface Buyer {
  id: string;
  secret: string;
}

/** Whether this tax number and secret give the buyer on the record. */
export const isBuyer = (ref: string, { id, secret }: Buyer): boolean =>
  /^[0-9a-f]{64}$/.test(secret) && toHex(hiddenBuyerRef(fromHex(secret), id)) === ref;

/** Whether the record's buyer is hidden or foreign, so that nobody can look it up. */
export const isHidden = (ref: string | null): ref is string =>
  !!ref && /^[0-9a-f]{64}$/.test(ref) && !namesBuyer(fromHex(ref));

/** A link that shows the buyer to whoever opens it. Browsers never send the part after the # to a server. */
export const buyerLink = (origin: string, key: string, { id, secret }: Buyer): string =>
  `${origin}/explorer?key=${key}#${new URLSearchParams({ buyer: id, secret })}`;

export function buyerFrom(hash: string): Buyer | undefined {
  const p = new URLSearchParams(hash.replace(/^#/, ''));
  const [id, secret] = [p.get('buyer'), p.get('secret')];
  return id && secret ? { id, secret } : undefined;
}

// The secret cannot be worked out again, so the seller's browser keeps it.
const slot = (key: string) => `pledge.buyer.${key}`;
export const keepBuyer = (key: string, buyer: Buyer) => kept.set(slot(key), JSON.stringify(buyer));
export function keptBuyer(key: string): Buyer | undefined {
  try {
    return (JSON.parse(kept.get(slot(key)) ?? 'null') as Buyer | null) ?? undefined;
  } catch {
    return undefined;
  }
}

/** All that the network keeps about a transaction: the call as it was sent, its result, and every change it made. */
export async function readBack(s: Session, hash: string): Promise<Uint8Array> {
  for (let tries = 0; tries < 10; tries++) {
    const sent = await s.net.server.getTransaction(hash);
    if (sent.status === 'SUCCESS')
      return concat(...[sent.envelopeXdr, sent.resultXdr, sent.resultMetaXdr].map((part) => part.toXdr()));
    await pause(1000);
  }
  throw new Error('Stellar’s server does not show the transaction yet.');
}

/** What a visitor's words may look like inside a transaction: as text, as a plain amount, and as the bytes behind a hash or an account. */
export function forms(words: string): Uint8Array[] {
  const text = words.trim();
  const plain = text.replace(/\s*[A-Z]{3}$/i, '').replace(/,/g, '');
  // An invoice may write 567.50 as 567.5. Two digits alone stand somewhere in every transaction.
  const amounts = /^\d+(\.\d+)?$/.test(plain) ? [plain, String(Number(plain))].filter((a) => a.length > 2) : [];
  return [
    utf8(text),
    ...[...new Set(amounts)].filter((a) => a !== text).map(utf8),
    ...(/^([0-9a-f]{2}){16,}$/i.test(text) ? [fromHex(text.toLowerCase())] : []),
    ...(StrKey.isValidEd25519PublicKey(text) ? [new Uint8Array(StrKey.decodeEd25519PublicKey(text))] : []),
    ...(StrKey.isValidContract(text) ? [new Uint8Array(StrKey.decodeContract(text))] : []),
  ];
}

/** Whether `bytes` hold `value` anywhere. */
export function holds(bytes: Uint8Array, value: Uint8Array): boolean {
  if (!value.length) return false;
  for (
    let i = bytes.indexOf(value[0]!);
    i !== -1 && i + value.length <= bytes.length;
    i = bytes.indexOf(value[0]!, i + 1)
  ) {
    if (value.every((b, n) => bytes[i + n] === b)) return true;
  }
  return false;
}
