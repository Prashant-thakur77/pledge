import { type GovKey, type InvoiceRecord, Status, fromHex, toHex, utf8 } from '@pledge/sdk';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  PAGES,
  type Register,
  type Row,
  answer,
  check,
  compare,
  headline,
  pagesText,
  codesIn,
  remembering,
  rowsOf,
  toCsv,
  unread,
} from '../src/lib/pile';
import { signedIn } from '../src/lib/qr';

const { key, cases } = JSON.parse(readFileSync(new URL('../../../fixtures/checks.json', import.meta.url), 'utf8'));
const gov: GovKey = {
  kid: utf8(key.kid),
  issuer: utf8(key.issuer),
  modulus: fromHex(key.modulus),
  not_before: BigInt(key.not_before),
  not_after: BigInt(key.not_after),
  test: false,
};
const token = (name: string): string => cases.find((c: { name: string }) => c.name === name).token;
const good = token('as signed');
const row = (id: number, t: string | undefined, more: Partial<Row> = {}): Row => ({
  id,
  source: `file-${id}.pdf`,
  ...(t && { token: t }),
  ...more,
});
const holding = (status?: number): Register => ({
  key: async (kid) => (toHex(kid) === toHex(gov.kid) ? gov : undefined),
  record: async () => (status === undefined ? undefined : ({ status } as InvoiceRecord)),
});
const title = async (t: string, status?: number) => answer(await check(row(1, t), holding(status)))?.title;

it('finds signed codes in any text, and nothing else', () => {
  expect(signedIn(`number,qr\n1,"${good}"\n2,${good}\nupi://pay?pa=x@y`)).toEqual([good, good]);
  expect(signedIn('eyJhbGciOiJIUzI1NiJ9.e30.abc')).toEqual([]);
  // An e-mail breaks a long code into lines, also right behind a dot.
  const broken = good.replace(/(.{76})/g, '$1\r\n').replace('.', '.\n');
  expect(signedIn(`Our invoice:\n\n${broken}\n\nThank you`)).toEqual([good]);
  expect(signedIn(`${broken}\n${broken}`)).toEqual([good, good]);
  // A portal's answer to the seller holds the signed invoice and the signed code.
  const [head, , signature] = good.split('.');
  const whole = [
    head,
    Buffer.from(
      JSON.stringify({ data: JSON.stringify({ SellerDtls: { Gstin: '00AAAAA0000A1ZT' } }), iss: 'NIC' }),
    ).toString('base64url'),
    signature,
  ].join('.');
  expect(signedIn(JSON.stringify({ SignedInvoice: whole, SignedQRCode: good }))).toEqual([good]);
});

it('says what the register knows about a signed invoice', async () => {
  expect(await title(good)).toBe('Signed, not registered');
  expect(await title(good, Status.Registered)).toBe('Signed and free');
  expect(await title(good, Status.Pledged)).toBe('Already financed');
  expect(await title(good, Status.PartiallyPaid)).toBe('Already financed');
  expect(await title(good, Status.Disputed)).toBe('Disputed');
  for (const over of [Status.Paid, Status.Released, Status.Cancelled]) expect(await title(good, over)).toBe('Closed');
});

it('names what is wrong with the others, without asking the register about them', async () => {
  const never: Register = {
    ...holding(),
    record: async () => {
      throw new Error('asked');
    },
  };
  const names = {
    'the signature of another invoice': 'Altered',
    'a key nobody holds': 'Unknown signer',
    'a credit note': 'Nothing to finance',
    'two parts': 'Not readable',
    'issued after the key was withdrawn': 'Wrong key',
  };
  for (const [name, want] of Object.entries(names))
    expect([name, answer(await check(row(1, token(name)), never))?.title]).toEqual([name, want]);
  expect(answer(row(1, undefined, { unread: 'No code.' }))).toMatchObject({ tone: 'look', text: 'No code.' });
});

it('does not take silence for a free invoice', async () => {
  let calls = 0;
  const down: Register = remembering({
    ...holding(),
    record: async () => {
      calls++;
      throw new Error('down');
    },
  });
  const got = await check(row(1, good), down);
  expect([got.silent, got.record, calls]).toEqual([true, undefined, 3]);
  expect(answer(got)).toMatchObject({ tone: 'look', title: 'No answer' });
  const noKey: Register = remembering({
    ...holding(),
    key: async () => {
      throw new Error('down');
    },
  });
  expect(answer(await check(row(1, good), noKey))).toMatchObject({ tone: 'look', title: 'No answer' });
  // Nothing is said while the answer is still on its way.
  expect(answer(row(1, good))).toBeUndefined();
  // Nor does it count as checked.
  expect(headline([got])).toBe('0 invoices checked, 1 without an answer');
  expect(headline([await check(row(2, good), holding()), got, row(3, undefined, { unread: 'No code.' })])).toBe(
    '1 invoice checked, 1 without an answer, 1 not read',
  );
}, 15_000);

it('asks for a signing key once, and again only if nobody answered', async () => {
  let calls = 0;
  const register = remembering({
    ...holding(),
    key: async () => {
      calls++;
      return gov;
    },
  });
  await Promise.all([1, 2, 3].map((n) => check(row(n, good), register)));
  expect(calls).toBe(1);
});

it('finds copies, and sales that look the same under another number', async () => {
  const rows = await Promise.all(
    [good, token('an amount in quotes'), good, token('the signature of another invoice')].map((t, i) =>
      check(row(i + 1, t), holding()),
    ),
  );
  const changed = rows[1]!.checked!;
  if (!changed.ok) throw new Error('unreachable');
  const twin = { ...rows[1]!, checked: { ...changed, invoice: { ...changed.invoice, key: new Uint8Array(32) } } };
  const pile = [rows[0]!, twin, rows[2]!, rows[3]!];
  const others = compare(pile);
  expect(pile.map((r) => answer(r, others.get(r.id))?.title)).toEqual([
    'More than once here',
    'Looks like another',
    'Twice in this pile',
    'Altered',
  ]);
  expect(answer(pile[2]!, others.get(3))!.text).toContain('file-1.pdf');
  // Whoever reads only the first of a pair must see it too.
  expect(answer(rows[0]!, compare([rows[0]!, twin]).get(1))).toMatchObject({
    tone: 'look',
    title: 'Looks like another',
  });
  expect(answer(rows[0]!, compare([rows[0]!, rows[2]!]).get(1))!.text).toContain(
    'the same invoice is also in file-3.pdf',
  );
  // What the register says comes first.
  expect(answer({ ...rows[0]!, record: { status: Status.Pledged } as InvoiceRecord }, others.get(1))!.title).toBe(
    'Already financed',
  );
});

it('marks the genuine invoice when an altered version of it is in the pile', async () => {
  const [head, body, signature] = good.split('.') as [string, string, string];
  const altered = [
    head,
    Buffer.from(Buffer.from(body, 'base64url').toString().replace('118000.5', '918000.5')).toString('base64url'),
    signature,
  ].join('.');
  const pile = await Promise.all([altered, good].map((t, i) => check(row(i + 1, t), holding(Status.Registered))));
  const others = compare(pile);
  expect(pile.map((r) => answer(r, others.get(r.id)))).toMatchObject([
    { tone: 'stop', title: 'Altered' },
    { tone: 'look', text: expect.stringMatching(/signed and free\. But an altered version of it is in file-1\.pdf\./) },
  ]);
});

it('says what is wrong with a file it cannot use', async () => {
  const why = async (name: string, body: string) => codesIn(new File([body], name)).then(({ codes }) => codes, unread);
  expect(await why('notes.txt', `the code: ${good}`)).toEqual([good]);
  expect(await why('invoice.docx', 'PK\u0003\u0004\0\0word')).toMatch(/kind of file cannot be read here/);
  expect(unread(Object.assign(new Error('No password given'), { name: 'PasswordException' }))).toMatch(
    /has a password/,
  );
  expect(unread(new Error('Invalid PDF structure.'))).toMatch(/could not be opened/);
});

it('says what it left out of a file', () => {
  expect(rowsOf('a.pdf', { codes: ['x'], pages: 2 })).toEqual([{ source: 'a.pdf', token: 'x' }]);
  expect(rowsOf('a.pdf', { codes: ['x', 'y'], pages: PAGES + 5 })).toEqual([
    { source: 'a.pdf (1)', token: 'x' },
    { source: 'a.pdf (2)', token: 'y' },
    {
      source: `a.pdf, from page ${PAGES + 1}`,
      unread: expect.stringContaining(`first ${PAGES} of its ${PAGES + 5} pages`),
    },
  ]);
  expect(rowsOf('a.pdf', { codes: [], pages: 3 })).toEqual([
    { source: 'a.pdf', unread: expect.stringContaining('No signed QR code') },
  ]);
  expect(pagesText([2, 5, 6, 7, 9])).toBe('pages 2, 5–7, 9');
  expect(toCsv([], [{ source: 'a.pdf', pages: [2, 3] }]).split('\r\n')[1]).toContain(
    '"No signed code was found on pages 2–3."',
  );
});

it('writes a spreadsheet that cannot run a file name', async () => {
  const csv = toCsv([await check(row(1, good, { source: '=cmd|"x"!A1' }), holding())]);
  const [head, line] = csv.split('\r\n');
  expect(head!.split(',').length).toBe(12);
  // Whether an invoice is free is true for one moment only.
  expect(line).toMatch(/"20\d\d-\d\d-\d\d \d\d:\d\d UTC"$/);
  expect(line).toContain(`"'=cmd|""x""!A1"`);
  expect(line).toContain('"118000.50"');
  expect(line).toContain('"2026-12-01"');
});
