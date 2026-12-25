// Checks a signed e-invoice where it is, without sending it anywhere. The rules
// and their order are the contract's `inspect`. `fixtures/checks.json` holds
// both to the same answers.
import { concat, fromBase64Url, utf8 } from './bytes.ts';
import { DocumentError, type IndiaInvoice, parseIndiaQr } from './documents.ts';
import type { GovKey } from './generated/types.ts';
import type { ErrorCode } from './registry.ts';

export type Checked =
  | { ok: true; invoice: IndiaInvoice; /** Signed with a key made for demonstrations. */ test: boolean }
  | {
      ok: false;
      code: ErrorCode;
      /** What the document says, if it can be read. Do not trust it. */ claims?: IndiaInvoice;
    };

/** Gives the register's key with this identifier, for example `gov_key` of the registry client. */
export type KeyOf = (kid: string) => Promise<GovKey | undefined>;

const LONGEST = 1536;
const CANCEL_WINDOW = 86_400;
const base64Url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

export async function checkIndiaQr(text: string, keyOf: KeyOf, now = Date.now() / 1000): Promise<Checked> {
  const token = text.trim();
  const parts = token.split('.');
  if (token.length > LONGEST || parts.length !== 3 || parts.some((p) => !p)) return { ok: false, code: 22 };
  const [header, payload, signature] = parts as [string, string, string];
  const { alg, kid } = open(header) ?? {};
  if (alg !== 'RS256' || typeof kid !== 'string') return { ok: false, code: 22 };

  let claims: IndiaInvoice | undefined;
  let wrong: ErrorCode = 22;
  try {
    claims = parseIndiaQr(token);
  } catch (e) {
    if (e instanceof DocumentError && e.unsupported) wrong = 19;
  }
  const no = (code: ErrorCode): Checked => ({ ok: false, code, ...(claims && { claims }) });

  const key = await keyOf(kid);
  if (!key) return no(4);
  if (!(await signed(`${header}.${payload}`, signature, key.modulus))) return no(3);
  const issuer = open(payload)?.iss;
  if (typeof issuer !== 'string') return no(22);
  if (issuer !== new TextDecoder().decode(key.issuer)) return no(3);
  if (!claims) return no(wrong);
  if (claims.issued < Number(key.not_before) || claims.issued > Number(key.not_after)) return no(5);
  if (now < claims.issued + CANCEL_WINDOW) return no(6);
  return { ok: true, invoice: claims, test: key.test };
}

function open(part: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fromBase64Url(part))) ?? undefined;
  } catch {
    return undefined;
  }
}

/** RSA-2048 with SHA-256 and the exponent 65537. */
async function signed(text: string, signature: string, modulus: Uint8Array): Promise<boolean> {
  let bytes: Uint8Array;
  try {
    bytes = fromBase64Url(signature);
  } catch {
    return false;
  }
  // Every signature has one spelling. Another one with the same bytes is not what the government wrote.
  if (bytes.length !== 256 || base64Url(bytes) !== signature) return false;
  const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: base64Url(modulus), e: 'AQAB' }, rsa, false, [
    'verify',
  ]);
  return crypto.subtle.verify(rsa.name, key, concat(bytes) as BufferSource, utf8(text) as BufferSource);
}
