import { type GovKey, type InvoiceRecord, Status, fromHex, toHex, utf8 } from '@pledge/sdk';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { type Register, type Row, answer, check, compare, remembering, toCsv } from '../src/lib/pile';
import { signedIn } from '../src/lib/qr';

const { key, cases } = JSON.parse(readFileSync(new URL('../../../fixtures/checks.json', import.meta.url), 'utf8'));
const gov: GovKey = { kid: utf8(key.kid), issuer: utf8(key.issuer), modulus: fromHex(key.modulus), not_before: BigInt(key.not_before), not_after: BigInt(key.not_after), test: false };
const token = (name: string): string => cases.find((c: { name: string }) => c.name === name).token;
const good = token('as signed');
const row = (id: number, t: string | undefined, more: Partial<Row> = {}): Row => ({ id, source: `file-${id}.pdf`, ...(t && { token: t }), ...more });
const holding = (status?: number): Register => ({
  key: async (kid) => (toHex(kid) === toHex(gov.kid) ? gov : undefined),
  record: async () => (status === undefined ? undefined : { status } as InvoiceRecord),
});
const title = async (t: string, status?: number) => answer(await check(row(1, t), holding(status)))?.title;

it('finds signed codes in any text, and nothing else', () => {
  expect(signedIn(`number,qr\n1,"${good}"\n2,${good}\nupi://pay?pa=x@y`)).toEqual([good, good]);
  expect(signedIn('eyJhbGciOiJIUzI1NiJ9.e30.abc')).toEqual([]);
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
  const never: Register = { ...holding(), record: async () => { throw new Error('asked'); } };
  const names = { 'the signature of another invoice': 'Altered', 'a key nobody holds': 'Unknown signer', 'a credit note': 'Nothing to finance', 'two parts': 'Not readable', 'issued after the key was withdrawn': 'Wrong key' };
  for (const [name, want] of Object.entries(names)) expect([name, answer(await check(row(1, token(name)), never))?.title]).toEqual([name, want]);
  expect(answer(row(1, undefined, { unread: 'No code.' }))).toMatchObject({ tone: 'look', text: 'No code.' });
});

it('does not take silence for a free invoice', async () => {
  let calls = 0;
  const down: Register = remembering({ ...holding(), record: async () => { calls++; throw new Error('down'); } });
  const got = await check(row(1, good), down);
  expect([got.silent, got.record, calls]).toEqual([true, undefined, 3]);
  expect(answer(got)).toMatchObject({ tone: 'look', title: 'No answer' });
  const noKey: Register = remembering({ ...holding(), key: async () => { throw new Error('down'); } });
  expect(answer(await check(row(1, good), noKey))).toMatchObject({ tone: 'look', title: 'No answer' });
  // Nothing is said while the answer is still on its way.
  expect(answer(row(1, good))).toBeUndefined();
}, 15_000);

it('asks for a signing key once, and again only if nobody answered', async () => {
  let calls = 0;
  const register = remembering({ ...holding(), key: async () => { calls++; return gov; } });
  await Promise.all([1, 2, 3].map((n) => check(row(n, good), register)));
  expect(calls).toBe(1);
});

it('finds copies, and sales that look the same under another number', async () => {
  const rows = await Promise.all([good, token('an amount in quotes'), good, token('the signature of another invoice')].map((t, i) => check(row(i + 1, t), holding())));
  const changed = rows[1]!.checked!;
  if (!changed.ok) throw new Error('unreachable');
  const twin = { ...rows[1]!, checked: { ...changed, invoice: { ...changed.invoice, key: new Uint8Array(32) } } };
  const pile = [rows[0]!, twin, rows[2]!, rows[3]!];
  const others = compare(pile);
  expect(pile.map((r) => answer(r, others.get(r.id))?.title)).toEqual(['Signed, not registered', 'Looks like another', 'Twice in this pile', 'Altered']);
  expect(answer(pile[2]!, others.get(3))!.text).toContain('file-1.pdf');
});

it('writes a spreadsheet that cannot run a file name', async () => {
  const csv = toCsv([await check(row(1, good, { source: '=cmd|"x"!A1' }), holding())]);
  const [head, line] = csv.split('\r\n');
  expect(head!.split(',').length).toBe(11);
  expect(line).toContain(`"'=cmd|""x""!A1"`);
  expect(line).toContain('"118000.50"');
  expect(line).toContain('"2026-12-01"');
});
