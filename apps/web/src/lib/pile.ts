// Checks many invoices at once, in the browser. The files are never sent. The
// register is asked for one fingerprint per invoice.
import { type Checked, type ErrorCode, type GovKey, type IndiaInvoice, type InvoiceRecord, ERRORS, Status, checkIndiaQr, toHex, utf8 } from '@pledge/sdk';
import { money } from './format';
import { NoReader, readQrs, signedIn } from './qr';

/** One invoice of the pile, or a file in which none was found. */
export interface Row {
  id: number;
  source: string;
  token?: string;
  /** Why there is no token. */
  unread?: string;
  checked?: Checked;
  /** The register's record, null if it has none, undefined while nobody has answered. */
  record?: InvoiceRecord | null;
  /** The network did not answer. */
  silent?: boolean;
}

export type Tone = 'stop' | 'look' | 'fine';
export interface Answer { tone: Tone; title: string; text: string }

const PAGES = 60;
const PDF_SIDE = 2_600;

/** The signed codes in a file, each once: a PDF often holds the original, the duplicate and the triplicate. */
export async function codesIn(file: File): Promise<string[]> {
  const kind = file.type || file.name.toLowerCase();
  if (/pdf$/.test(kind)) return [...new Set(await codesInPdf(file))];
  if (/^image\/|\.(png|jpe?g|webp|heic)$/.test(kind)) {
    const image = await createImageBitmap(file);
    try { return [...new Set((await readQrs(image, image.width, image.height)).flatMap(signedIn))]; } finally { image.close(); }
  }
  return [...new Set(signedIn(await file.text()))];
}

/** Why a file gave nothing. */
export const unread = (e?: unknown): string => {
  if (e instanceof NoReader) return e.message;
  return e ? 'This file could not be opened. Use PDF, PNG, JPEG or a text file.'
    : 'No signed QR code was found in it. Send a sharper picture, or the PDF from the seller’s software.';
};

async function codesInPdf(file: File): Promise<string[]> {
  const pdf = await import('pdfjs-dist/legacy/build/pdf.min.mjs');
  pdf.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).href;
  const task = pdf.getDocument({ data: new Uint8Array(await file.arrayBuffer()), wasmUrl: '/pdf/' });
  const canvas = document.createElement('canvas');
  const found: string[] = [];
  try {
    const document = await task.promise;
    for (let n = 1; n <= Math.min(document.numPages, PAGES); n++) {
      const page = await document.getPage(n);
      const { width, height } = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: PDF_SIDE / Math.max(width, height) });
      [canvas.width, canvas.height] = [Math.round(viewport.width), Math.round(viewport.height)];
      await page.render({ canvas, viewport }).promise;
      found.push(...(await readQrs(canvas, canvas.width, canvas.height)).flatMap(signedIn));
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return found;
}

/** What the check needs from the network. Both throw when nobody answers. */
export interface Register {
  key(kid: Uint8Array): Promise<GovKey | undefined>;
  record(key: Uint8Array): Promise<InvoiceRecord | undefined>;
}

/** Asks again after a short wait, because the public server turns away some calls of a large pile. */
async function patient<T>(ask: () => Promise<T>): Promise<T> {
  for (const wait of [400, 1500]) {
    try { return await ask(); } catch { await new Promise((done) => setTimeout(done, wait)); }
  }
  return ask();
}

/** A register that asks for each signing key once. */
export function remembering(register: Register): Register {
  const keys = new Map<string, Promise<GovKey | undefined>>();
  return {
    key(kid) {
      const name = toHex(kid);
      const known = keys.get(name) ?? patient(() => register.key(kid));
      keys.set(name, known);
      known.catch(() => keys.delete(name));
      return known;
    },
    record: (key) => patient(() => register.record(key)),
  };
}

export async function check(row: Row, register: Register): Promise<Row> {
  if (!row.token) return row;
  let checked: Checked | undefined;
  try {
    checked = await checkIndiaQr(row.token, (kid) => register.key(utf8(kid)));
    return { ...row, checked, ...(checked.ok && { record: (await register.record(checked.invoice.key)) ?? null }) };
  } catch {
    return { ...row, checked, silent: true };
  }
}

const invoiceOf = (row: Row): IndiaInvoice | undefined => (row.checked?.ok ? row.checked.invoice : undefined);
/** Two invoices with these in common may stand for one sale. */
const sale = (i: IndiaInvoice) => [i.sellerGstin, i.buyerGstin, i.face, Math.floor((i.issued + 19_800) / 86_400)].join(' ');

/** For each row, an earlier one with the same invoice, or one with another number that looks like the same sale. */
export function compare(rows: Row[]): Map<number, { copy?: Row; like?: Row }> {
  const [byKey, bySale] = [new Map<string, Row>(), new Map<string, Row>()];
  const out = new Map<number, { copy?: Row; like?: Row }>();
  for (const row of rows) {
    const invoice = invoiceOf(row);
    if (!invoice) continue;
    const [copy, like] = [byKey.get(toHex(invoice.key)), bySale.get(sale(invoice))];
    if (copy) { out.set(row.id, { copy }); continue; }
    if (like) out.set(row.id, { like });
    byKey.set(toHex(invoice.key), row);
    if (!like) bySale.set(sale(invoice), row);
  }
  return out;
}

const REFUSED: Partial<Record<ErrorCode, (claims?: IndiaInvoice) => Answer>> = {
  3: (c) => ({ tone: 'stop', title: 'Altered', text: `The government’s signature does not fit this document.${c ? ` It now says ${money(c.face, 'INR')}, and the government did not sign that.` : ''}` }),
  4: () => ({ tone: 'look', title: 'Unknown signer', text: 'The register holds the keys that the government’s two portals have used since September 2024. Private portals sign with keys of their own.' }),
  5: () => ({ tone: 'stop', title: 'Wrong key', text: 'The key that signed it was not in use on the invoice date.' }),
  6: () => ({ tone: 'look', title: 'Too new', text: 'It was issued less than 24 hours ago, so the seller can still cancel it at the portal. Check it again tomorrow.' }),
  19: () => ({ tone: 'stop', title: 'Nothing to finance', text: 'It is a credit or debit note, or its seller has no Indian tax number.' }),
};

export function answer(row: Row, other: { copy?: Row; like?: Row } = {}): Answer | undefined {
  if (row.unread) return { tone: 'look', title: 'Not read', text: row.unread };
  if (row.checked && !row.checked.ok) {
    const { code, claims } = row.checked;
    return REFUSED[code]?.(claims) ?? { tone: 'look', title: 'Not readable', text: ERRORS[code][1] };
  }
  if (other.copy) return { tone: 'stop', title: 'Twice in this pile', text: `It is the same invoice as in ${other.copy.source}.` };
  if (row.silent) return { tone: 'look', title: 'No answer', text: row.checked ? 'The signature is good. The register did not answer, so nobody can say now whether it is free.' : 'The register did not answer. Check it again in a minute.' };
  if (row.record === undefined) return undefined;
  const status = row.record?.status;
  if (status === Status.Pledged || status === Status.PartiallyPaid) return { tone: 'stop', title: 'Already financed', text: 'Another financier holds it in the register.' };
  if (status === Status.Disputed) return { tone: 'stop', title: 'Disputed', text: 'The buyer disputes it.' };
  if (status === Status.Paid || status === Status.Released || status === Status.Cancelled) return { tone: 'stop', title: 'Closed', text: 'It was paid, closed or cancelled in the register.' };
  if (other.like) return { tone: 'look', title: 'Looks like another', text: `Seller, buyer, amount and day are the same as in ${other.like.source}, under another number. Ask the buyer whether these are two sales.` };
  return status === Status.Registered
    ? { tone: 'fine', title: 'Signed and free', text: 'It is in the register, and nobody has financed it.' }
    : { tone: 'fine', title: 'Signed, not registered', text: 'Nobody has put it in this register. A lender who does not use the register may still hold it.' };
}

/** A spreadsheet runs a cell that starts with one of these. */
const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;

export function toCsv(rows: Row[]): string {
  const others = compare(rows);
  const lines = rows.map((row) => {
    const a = answer(row, others.get(row.id));
    const i = row.checked?.ok ? row.checked.invoice : row.checked?.claims;
    return [
      row.source, i?.documentNumber ?? '', i?.sellerGstin ?? '', i?.buyerGstin ?? '', i ? money(i.face, '').trim().replace(/,/g, '') : '',
      i ? new Date((i.issued + 19_800) * 1000).toISOString().slice(0, 10) : '', a ? { stop: 'Stop', look: 'Look', fine: 'Fine' }[a.tone] : '', a?.title ?? '', a?.text ?? '',
      row.checked?.ok && row.checked.test ? 'TEST key' : '', i ? toHex(i.key) : '',
    ];
  });
  return [['File', 'Invoice', 'Seller', 'Buyer', 'Amount in INR', 'Issued', 'Answer', 'Finding', 'Reason', 'Key', 'Fingerprint'], ...lines]
    .map((l) => l.map(cell).join(',')).join('\r\n');
}
