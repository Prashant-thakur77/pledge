// Writes fixtures/checks.json: e-invoices that are right or wrong in one way
// each, with the answer they must get. The contract and the SDK are both tested
// against it. A new key signs them each time, and is forgotten afterwards.
import { createHash, createSign, generateKeyPairSync } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const b64 = (text: string) => Buffer.from(text).toString('base64url');
const at = (text: string) => Date.parse(text) / 1000;
/** The moment of the check, and the period in which the key was used. */
const now = at('2026-12-20T00:00:00Z');
const key = {
  kid: 'CASES-1',
  issuer: 'NIC',
  not_before: at('2026-06-01T00:00:00Z'),
  not_after: at('2027-05-01T00:00:00Z'),
  modulus: Buffer.from(publicKey.export({ format: 'jwk' }).n!, 'base64url').toString('hex'),
};

const invoice: Record<string, string> = {
  SellerGstin: '"00AAAAA0000A1ZT"',
  BuyerGstin: '"00BBBBB0000B1ZT"',
  DocNo: '"A/17"',
  DocTyp: '"INV"',
  DocDt: '"01/12/2026"',
  TotInvVal: '118000.5',
  ItemCnt: '2',
  Irn: `"${createHash('sha256').update('case').digest('hex')}"`,
  IrnDt: '"2026-12-01 10:30:00"',
};
const flat = (fields: Record<string, string>) =>
  `{${Object.entries(fields)
    .map(([k, v]) => `"${k}":${v}`)
    .join(',')}}`;
const sign = (header: string, payload: string) => {
  const text = `${b64(header)}.${b64(payload)}`;
  return `${text}.${createSign('RSA-SHA256').update(text).sign(privateKey).toString('base64url')}`;
};
const HEADER = JSON.stringify({ alg: 'RS256', kid: key.kid, typ: 'JWT' });
const qr = (change: Record<string, string> = {}, { header = HEADER, iss = 'NIC' } = {}) =>
  sign(header, JSON.stringify({ iss, data: flat({ ...invoice, ...change }) }));

const good = qr();
const [h, p, s] = good.split('.') as [string, string, string];
const swap = (text: string, i: number) => text.slice(0, i) + (text[i] === 'A' ? 'B' : 'A') + text.slice(i + 1);
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** The last character carries four bits that decoders ignore. */
const respelled = s.slice(0, -1) + ALPHABET[ALPHABET.indexOf(s.at(-1)!) + 1];

const cases: [name: string, token: string, code: number][] = [
  ['as signed', good, 0],
  ['a buyer without a tax number', qr({ BuyerGstin: '"URP"' }), 0],
  ['an amount in quotes', qr({ TotInvVal: '"118000.50"' }), 0],
  ['an amount with zeros after the paise', qr({ TotInvVal: '118000.5000' }), 0],
  [
    'spaces in the document',
    sign(HEADER, JSON.stringify({ iss: 'NIC', data: flat(invoice).replace(/":/g, '" : ') })),
    0,
  ],
  ['issued exactly 24 hours ago', qr({ IrnDt: '"2026-12-19 05:30:00"' }), 0],
  ['issued a second less than 24 hours ago', qr({ IrnDt: '"2026-12-19 05:30:01"' }), 6],
  ['issued the second the key came into use', qr({ IrnDt: '"2026-06-01 05:30:00"' }), 0],
  ['issued a second before the key came into use', qr({ IrnDt: '"2026-06-01 05:29:59"' }), 5],
  ['issued after the key was withdrawn', qr({ IrnDt: '"2027-05-01 05:30:01"' }), 5],
  ['one character of the content changed', [h, swap(p, 60), s].join('.'), 3],
  ['content that is no longer readable', [h, `${p.slice(0, 40)}____${p.slice(44)}`, s].join('.'), 3],
  ['one character of the signature changed', [h, p, swap(s, 100)].join('.'), 3],
  ['the signature spelled another way', [h, p, respelled].join('.'), 3],
  ['half a signature', [h, p, s.slice(0, 172)].join('.'), 3],
  ['the signature of another invoice', [h, p, qr({ TotInvVal: '9' }).split('.')[2]].join('.'), 3],
  ['another issuer', qr({}, { iss: 'TEST' }), 3],
  ['a key nobody holds', qr({}, { header: JSON.stringify({ alg: 'RS256', kid: 'CASES-2' }) }), 4],
  ['another algorithm', qr({}, { header: JSON.stringify({ alg: 'none', kid: key.kid }) }), 22],
  ['no key named', qr({}, { header: JSON.stringify({ alg: 'RS256' }) }), 22],
  ['a credit note', qr({ DocTyp: '"CRN"' }), 19],
  ['a debit note', qr({ DocTyp: '"DBN"' }), 19],
  ['a seller without a tax number', qr({ SellerGstin: '"URP"' }), 19],
  ['a third decimal', qr({ TotInvVal: '118000.505' }), 22],
  ['a negative amount', qr({ TotInvVal: '-118000.5' }), 22],
  ['an amount with an exponent', qr({ TotInvVal: '1e3' }), 22],
  ['an empty amount', qr({ TotInvVal: '""' }), 22],
  [
    'two amounts',
    sign(HEADER, JSON.stringify({ iss: 'NIC', data: flat(invoice).replace('{', '{"TotInvVal":1,') })),
    22,
  ],
  ['a list inside', qr({ ItemCnt: '[1,2]' }), 22],
  ['a reference number in capitals', qr({ Irn: invoice.Irn!.toUpperCase() }), 22],
  ['a short reference number', qr({ Irn: '"ab"' }), 22],
  ['30 February', qr({ IrnDt: '"2026-02-30 10:00:00"' }), 22],
  ['24 o’clock', qr({ IrnDt: '"2026-12-01 24:00:00"' }), 22],
  ['a date in another form', qr({ IrnDt: '"01/12/2026 10:30:00"' }), 22],
  [
    'no date',
    sign(
      HEADER,
      JSON.stringify({
        iss: 'NIC',
        data: flat(Object.fromEntries(Object.entries(invoice).filter(([k]) => k !== 'IrnDt'))),
      }),
    ),
    22,
  ],
  ['a signed text that is no invoice', sign(HEADER, JSON.stringify({ iss: 'NIC', data: 'hello' })), 22],
  ['no content', sign(HEADER, JSON.stringify({ iss: 'NIC' })), 22],
  ['two parts', `${h}.${p}`, 22],
  ['four parts', `${good}.${s}`, 22],
  ['an empty signature', `${h}.${p}.`, 22],
  ['a text of 1,537 characters', `${h}.${p}.${s}`.padEnd(1537, 'A'), 22],
];
writeFileSync(
  new URL('../fixtures/checks.json', import.meta.url),
  `${JSON.stringify({ now, key, cases: cases.map(([name, token, code]) => ({ name, token, code })) }, null, 1)}\n`,
);
console.log(`${cases.length} cases`);
