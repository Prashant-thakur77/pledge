// Checks many invoices at once, in the browser. The files are never sent. The
// register is asked for one fingerprint per invoice.
import {
  type Checked,
  type ErrorCode,
  type GovKey,
  type IndiaInvoice,
  type InvoiceRecord,
  ERRORS,
  Status,
  checkIndiaQr,
  toHex,
  utf8,
} from '@pledge/sdk';
import { count, money } from './format';
import { NoReader, readQrs, signedIn } from './qr';

/** One invoice of the pile, or a file in which none was found. */
export interface Row {
  id: number;
  source: string;
  /** One of the sample files, whose names are made up. */
  sample?: boolean;
  token?: string;
  /** Why there is no token. */
  unread?: string;
  checked?: Checked;
  /** The register's record, null if it has none, undefined while nobody has answered. */
  record?: InvoiceRecord | null;
  /** The network did not answer. */
  silent?: boolean;
  /** When the register was asked. */
  asked?: Date;
}

export type Tone = 'stop' | 'look' | 'fine';
export interface Answer {
  tone: Tone;
  title: string;
  text: string;
}

/** Longer files are read up to here, and a row says so. */
export const PAGES = 300;
const PDF_SIDE = 2_600;

/** What a file held. A PDF also tells how many pages it has, and which of the pages that were read showed no signed code. */
export interface Found {
  codes: string[];
  pages?: number;
  bare?: number[];
}

/** The signed codes in a file, each once: a PDF often holds the original, the duplicate and the triplicate. */
export async function codesIn(file: File, onPage?: (page: number, of: number) => void): Promise<Found> {
  const kind = file.type || file.name.toLowerCase();
  if (/pdf$/.test(kind)) return codesInPdf(file, onPage);
  if (/^image\/|\.(png|jpe?g|webp|heic)$/.test(kind)) {
    const image = await createImageBitmap(file);
    try {
      return { codes: [...new Set((await readQrs(image, image.width, image.height)).flatMap(signedIn))] };
    } finally {
      image.close();
    }
  }
  const text = await file.text();
  // Text has no zero bytes. A Word file and a spreadsheet do.
  if (text.includes('\0')) throw new OtherKind();
  return { codes: [...new Set(signedIn(text))] };
}

/** The rows for what was found in a file. Whatever was left out gets a row of its own. */
export function rowsOf(name: string, { codes, pages = 0 }: Found): Omit<Row, 'id'>[] {
  const rows: Omit<Row, 'id'>[] = codes.map((token, n) => ({
    source: codes.length > 1 ? `${name} (${n + 1})` : name,
    token,
  }));
  if (pages > PAGES)
    rows.push({
      source: `${name}, from page ${PAGES + 1}`,
      unread: `Only the first ${PAGES} of its ${pages} pages were read. Split the file and add the rest.`,
    });
  return rows.length ? rows : [{ source: name, unread: unread() }];
}

/** Pages of a file on which no signed code was found. They can be second pages, or invoices whose code could not be read. */
export interface Gap {
  source: string;
  pages: number[];
}
/** page 3, or pages 2, 5–7 */
export const pagesText = (pages: number[]): string =>
  (pages.length > 1 ? 'pages ' : 'page ') +
  pages
    .reduce<[number, number][]>((runs, p) => {
      const last = runs.at(-1);
      if (last && p === last[1] + 1) last[1] = p;
      else runs.push([p, p]);
      return runs;
    }, [])
    .map(([from, to]) => (from === to ? `${from}` : `${from}\u2013${to}`))
    .join(', ');

/** The file is neither a picture, a PDF nor text. */
export class OtherKind extends Error {
  override message = 'This kind of file cannot be read here. Save it as a PDF and add that.';
}

/** Why a file gave nothing. */
export const unread = (e?: unknown): string => {
  if (e instanceof NoReader || e instanceof OtherKind) return e.message;
  if (e instanceof Error && e.name === 'PasswordException')
    return 'This PDF has a password. Save a copy without one and add that.';
  return e
    ? 'This file could not be opened. Use PDF, PNG, JPEG or a text file.'
    : 'No signed QR code was found in it. Send a sharper picture, or the PDF from the seller’s software.';
};

async function codesInPdf(file: File, onPage?: (page: number, of: number) => void): Promise<Found> {
  const pdf = await import('pdfjs-dist/legacy/build/pdf.min.mjs').catch(() => {
    throw new NoReader();
  });
  pdf.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).href;
  const task = pdf.getDocument({ data: new Uint8Array(await file.arrayBuffer()), wasmUrl: '/pdf/' });
  const canvas = document.createElement('canvas');
  const found = new Set<string>();
  const bare: number[] = [];
  try {
    const document = await task.promise.catch((e: unknown) => {
      // The other half of the library loads only now.
      throw e instanceof Error && e.message.includes('worker') ? new NoReader() : e;
    });
    const pages = document.numPages;
    for (let n = 1; n <= Math.min(pages, PAGES); n++) {
      onPage?.(n, Math.min(pages, PAGES));
      const page = await document.getPage(n);
      const { width, height } = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: PDF_SIDE / Math.max(width, height) });
      [canvas.width, canvas.height] = [Math.round(viewport.width), Math.round(viewport.height)];
      await page.render({ canvas, viewport }).promise;
      const codes = (await readQrs(canvas, canvas.width, canvas.height)).flatMap(signedIn);
      codes.forEach((code) => found.add(code));
      if (!codes.length) bare.push(n);
      page.cleanup();
    }
    return { codes: [...found], pages, bare };
  } finally {
    await task.destroy();
  }
}

/** What the check needs from the network. Both throw when nobody answers. */
export interface Register {
  key(kid: Uint8Array): Promise<GovKey | undefined>;
  record(key: Uint8Array): Promise<InvoiceRecord | undefined>;
}

/** Asks again after a short wait, because the public server turns away some calls of a large pile. */
async function patient<T>(ask: () => Promise<T>): Promise<T> {
  for (const wait of [400, 1500]) {
    try {
      return await ask();
    } catch {
      await new Promise((done) => setTimeout(done, wait));
    }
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
  const asked = new Date();
  let checked: Checked | undefined;
  try {
    checked = await checkIndiaQr(row.token, (kid) => register.key(utf8(kid)));
    return {
      ...row,
      asked,
      checked,
      ...(checked.ok && { record: (await register.record(checked.invoice.key)) ?? null }),
    };
  } catch {
    return { ...row, asked, checked, silent: true };
  }
}

const invoiceOf = (row: Row): IndiaInvoice | undefined => (row.checked?.ok ? row.checked.invoice : undefined);
/** Two invoices with these in common may stand for one sale. */
const sale = (i: IndiaInvoice) =>
  [i.sellerGstin, i.buyerGstin, i.face, Math.floor((i.issued + 19_800) / 86_400)].join(' ');

/** What the other rows of a pile say about one. */
export interface Others {
  /** An earlier row with the same invoice. */
  copy?: Row;
  /** A later row with the same invoice. */
  again?: Row;
  /** A row that says something else than the government signed for this invoice. */
  altered?: Row;
  /** A row with another number that looks like the same sale. */
  like?: Row;
}

/** Compares the rows of a pile. Every invoice of a suspicious group is marked, not only the later ones. */
export function compare(rows: Row[]): Map<number, Others> {
  const [byKey, bySale] = [new Map<string, Row>(), new Map<string, Row>()];
  const out = new Map<number, Others>();
  const note = (row: Row, more: Others) => out.set(row.id, { ...more, ...out.get(row.id) });
  for (const row of rows) {
    const invoice = invoiceOf(row);
    if (!invoice) continue;
    const [copy, like] = [byKey.get(toHex(invoice.key)), bySale.get(sale(invoice))];
    if (copy) {
      note(row, { copy });
      note(copy, { again: row });
      continue;
    }
    if (like) {
      note(row, { like });
      note(like, { like: row });
    }
    byKey.set(toHex(invoice.key), row);
    if (!like) bySale.set(sale(invoice), row);
  }
  for (const row of rows) {
    if (row.checked?.ok !== false || row.checked.code !== 3 || !row.checked.claims) continue;
    const genuine = byKey.get(toHex(row.checked.claims.key));
    if (genuine) note(genuine, { altered: row });
  }
  return out;
}

const REFUSED: Partial<Record<ErrorCode, (claims?: IndiaInvoice) => Answer>> = {
  3: (c) => ({
    tone: 'stop',
    title: 'Altered',
    text: `The government’s signature does not fit this document.${c ? ` It now says ${money(c.face, 'INR')}, and the government did not sign that.` : ''}`,
  }),
  4: () => ({
    tone: 'look',
    title: 'Unknown signer',
    text: 'The register holds the keys that the government’s two portals have used since September 2024. Private portals sign with keys of their own.',
  }),
  5: () => ({ tone: 'stop', title: 'Wrong key', text: 'The key that signed it was not in use on the invoice date.' }),
  6: () => ({
    tone: 'look',
    title: 'Too new',
    text: 'It was issued less than 24 hours ago, so the seller can still cancel it at the portal. Check it again tomorrow.',
  }),
  19: () => ({
    tone: 'stop',
    title: 'Nothing to finance',
    text: 'It is a credit or debit note, or its seller has no Indian tax number.',
  }),
};

export function answer(row: Row, other: Others = {}): Answer | undefined {
  if (row.unread) return { tone: 'look', title: 'Not read', text: row.unread };
  if (row.checked && !row.checked.ok) {
    const { code, claims } = row.checked;
    return REFUSED[code]?.(claims) ?? { tone: 'look', title: 'Not readable', text: ERRORS[code][1] };
  }
  if (other.copy)
    return { tone: 'stop', title: 'Twice in this pile', text: `It is the same invoice as in ${other.copy.source}.` };
  if (row.silent)
    return {
      tone: 'look',
      title: 'No answer',
      text: row.checked
        ? 'The signature is good. The register did not answer, so nobody can say now whether it is free.'
        : 'The register did not answer. Check it again in a minute.',
    };
  if (row.record === undefined) return undefined;
  const status = row.record?.status;
  if (status === Status.Pledged || status === Status.PartiallyPaid)
    return { tone: 'stop', title: 'Already financed', text: 'A financier holds it in the register.' };
  if (status === Status.Disputed) return { tone: 'stop', title: 'Disputed', text: 'The buyer disputes it.' };
  if (status === Status.Paid || status === Status.Released || status === Status.Cancelled)
    return { tone: 'stop', title: 'Closed', text: 'It was paid, closed or cancelled in the register.' };
  const free = status === Status.Registered;
  if (other.altered || other.again) {
    const why = [
      other.altered && `an altered version of it is in ${other.altered.source}`,
      other.again && `the same invoice is also in ${other.again.source}`,
    ].filter(Boolean);
    return {
      tone: 'look',
      title: 'More than once here',
      text: `This one is signed${free ? ' and free' : ', and the register does not have it'}. But ${why.join(', and ')}. Ask who sent them before you pay, and pay once.`,
    };
  }
  if (other.like)
    return {
      tone: 'look',
      title: 'Looks like another',
      text: `Seller, buyer, amount and day are the same as in ${other.like.source}, under another number. Ask the buyer whether these are two sales.`,
    };
  return free
    ? { tone: 'fine', title: 'Signed and free', text: 'It is in the register, and nobody has financed it.' }
    : {
        tone: 'fine',
        title: 'Signed, not registered',
        text: 'Nobody has put it in this register. A lender who does not use the register may still hold it.',
      };
}

/** What the pile came to. A file without an invoice does not count as one, and an invoice that the register said nothing about was not checked. */
export function headline(rows: Row[]): string {
  const read = rows.filter((r) => r.token && !r.silent).length;
  const silent = rows.filter((r) => r.silent).length;
  const not = rows.filter((r) => !r.token).length;
  return [
    `${count(read)} ${read === 1 ? 'invoice' : 'invoices'} checked`,
    ...(silent ? [`${count(silent)} without an answer`] : []),
    ...(not ? [`${count(not)} not read`] : []),
  ].join(', ');
}

/** A spreadsheet runs a cell that starts with one of these. */
const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;

export function toCsv(rows: Row[], gaps: Gap[] = []): string {
  const others = compare(rows);
  const lines = rows.map((row) => {
    const a = answer(row, others.get(row.id));
    const i = row.checked?.ok ? row.checked.invoice : row.checked?.claims;
    return [
      row.source,
      i?.documentNumber ?? '',
      i?.sellerGstin ?? '',
      i?.buyerGstin ?? '',
      i ? money(i.face, '').trim().replace(/,/g, '') : '',
      i ? new Date((i.issued + 19_800) * 1000).toISOString().slice(0, 10) : '',
      a ? { stop: 'Stop', look: 'Look', fine: 'Fine' }[a.tone] : '',
      a?.title ?? '',
      a?.text ?? '',
      row.checked?.ok && row.checked.test ? 'TEST key' : '',
      i ? toHex(i.key) : '',
      row.asked ? `${row.asked.toISOString().slice(0, 16).replace('T', ' ')} UTC` : '',
    ];
  });
  const missing = gaps.map((g) => [
    g.source,
    '',
    '',
    '',
    '',
    '',
    'Look',
    'Pages without a code',
    `No signed code was found on ${pagesText(g.pages)}.`,
    '',
    '',
    '',
  ]);
  return [
    [
      'File',
      'Invoice',
      'Seller',
      'Buyer',
      'Amount in INR',
      'Issued',
      'Answer',
      'Finding',
      'Reason',
      'Key',
      'Fingerprint',
      'Asked',
    ],
    ...lines,
    ...missing,
  ]
    .map((l) => l.map(cell).join(','))
    .join('\r\n');
}
