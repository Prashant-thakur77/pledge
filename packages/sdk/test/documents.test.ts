import { rpc, xdr } from '@stellar/stellar-sdk';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ERRORS,
  accountRef,
  ackKey,
  checkDigit,
  fromBase64Url,
  fromHex,
  hiddenBuyerRef,
  identifierHash,
  namesBuyer,
  parseChave,
  parseIndiaQr,
  refusalOf,
  registryError,
  toHex,
  tokenMeaning,
  unverifiedKey,
} from '../src/index.ts';
import refusals from './refusals.json' with { type: 'json' };

const fixture = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const keys = JSON.parse(fixture('fixtures/keys.json'));
const token = fixture('fixtures/in/nic_published_sample.jwt').trim();

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const qr = (data: object | string, header: object = { alg: 'RS256', kid: 'k' }) =>
  `${encode(header)}.${encode({ iss: 'TEST', data: typeof data === 'string' ? data : JSON.stringify(data) })}.c2ln`;
const invoice = {
  SellerGstin: '29AAAAA0000A1ZT',
  BuyerGstin: '27BBBBB0000B1ZT',
  DocNo: '1',
  DocTyp: 'INV',
  TotInvVal: 10.5,
  Irn: 'ab'.repeat(32),
  IrnDt: '2026-01-01 05:30:00',
};

describe('buyers', () => {
  it('tells a hidden buyer from one with a tax number', () => {
    const secret = new Uint8Array(32).fill(7);
    const [open, hidden] = [identifierHash(secret, invoice.BuyerGstin), hiddenBuyerRef(secret, invoice.BuyerGstin)];
    expect([namesBuyer(open), namesBuyer(hidden)]).toEqual([true, false]);
    expect(hidden.subarray(8)).toEqual(open.subarray(8));
    expect(namesBuyer(new Uint8Array(32).fill(1, 7, 8))).toBe(true);
  });
});

describe('Indian QR codes', () => {
  it('reads the published government sample', () => {
    const i = parseIndiaQr(`  ${token}\n`);
    expect(i).toMatchObject({
      kid: '4DE1544AE695BDC84EC7BC12F2F57F813F44E301',
      issuer: 'NIC',
      face: 200n,
      issued: 1752477240,
    });
    expect(toHex(i.key)).toBe(keys.india.key);
  });

  it('converts amounts and Indian time', () => {
    expect(parseIndiaQr(qr(invoice))).toMatchObject({ face: 1050n, issued: Date.UTC(2026, 0, 1) / 1000 });
    expect(parseIndiaQr(qr({ ...invoice, TotInvVal: 7 })).face).toBe(700n);
  });

  it.each([
    ['two parts', 'a.b'],
    ['not base64', '$.$.$'],
    ['another algorithm', qr(invoice, { alg: 'none', kid: 'k' })],
    ['no key id', qr(invoice, { alg: 'RS256' })],
    ['broken document', qr('{')],
    ['credit note', qr({ ...invoice, DocTyp: 'CRN' })],
    ['missing number', qr({ ...invoice, Irn: undefined })],
    ['short number', qr({ ...invoice, Irn: 'ab' })],
    ['negative amount', qr({ ...invoice, TotInvVal: -1 })],
    ['bad date', qr({ ...invoice, IrnDt: 'yesterday' })],
  ])('rejects %s', (_, text) => {
    expect(() => parseIndiaQr(text)).toThrow(expect.objectContaining({ name: 'DocumentError' }));
  });
});

describe('Brazilian access keys', () => {
  it('matches the contract for every fixture', () => {
    for (const { chave, key } of keys.brazil) expect(toHex(parseChave(chave).key)).toBe(key);
  });

  it('ignores the spaces people copy along', () => {
    const { chave, key } = keys.brazil[0];
    expect(toHex(parseChave(chave.replace(/(.{4})/g, '$1 ')).key)).toBe(key);
  });

  it('accepts a company number with letters, which Brazil issues since July 2026', () => {
    const key = '35261212ABC34501DE35550010000001231000000429'; // the same key as in the contract's test
    expect(parseChave(key).issuer).toBe('12ABC34501DE35');
    for (const bad of [key.toLowerCase(), `${key.slice(0, 18)}X5${key.slice(20)}`])
      expect(() => parseChave(bad)).toThrow();
  });

  it('rejects damaged keys', () => {
    const good: string = keys.brazil[0].chave;
    const redo = (body: string) => body + checkDigit(body);
    for (const bad of [
      good.slice(1),
      good.slice(0, 43) + ((Number(good[43]) + 1) % 10),
      redo('99' + good.slice(2, 43)),
      redo(good.slice(0, 4) + '13' + good.slice(6, 43)),
      redo(good.slice(0, 20) + '65' + good.slice(22, 43)),
      redo(good.slice(0, 25) + '000000000' + good.slice(34, 43)),
    ])
      expect(() => parseChave(bad), bad).toThrow(expect.objectContaining({ name: 'DocumentError' }));
  });
});

it('derives the same account keys as the contract', () => {
  for (const a of keys.accounts) {
    const reference = fromHex(a.reference);
    expect(toHex(ackKey(a.account, reference))).toBe(a.ack_key);
    expect(toHex(unverifiedKey(a.account, reference))).toBe(a.unverified_key);
    expect(toHex(accountRef(a.account))).toBe(a.account_ref);
  }
  expect(toHex(identifierHash(fromHex(keys.salt), parseIndiaQr(token).sellerGstin))).toBe(keys.india.seller_ref);
});

it('explains every contract error', () => {
  const source = fixture('contracts/registry/src/errors.rs');
  const inContract = [...source.matchAll(/^\s+(\w+) = (\d+),$/gm)].map((m) => [Number(m[2]), m[1]]);
  expect(Object.entries(ERRORS).map(([code, [name]]) => [Number(code), name])).toEqual(inContract);
  expect(registryError(new Error('HostError: Error(Contract, #2)\n...'))?.name).toBe('AlreadyPledged');
  expect(registryError('timeout')).toBeUndefined();
  expect(registryError(undefined)).toBeUndefined();
});

it('names the contract that refused a call, from answers recorded on testnet', () => {
  for (const { what, contract, code, error, events } of refusals) {
    const sim = {
      error,
      events: events.map((e) => xdr.DiagnosticEvent.fromXdr(e, 'base64')),
    } as unknown as rpc.Api.SimulateTransactionErrorResponse;
    expect(refusalOf(sim), what).toEqual({ contract, code });
    expect(refusalOf({ ...sim, events: [] }), what).toEqual({ contract: undefined, code });
  }
  expect(
    refusalOf({ error: 'timeout', events: [] } as unknown as rpc.Api.SimulateTransactionErrorResponse),
  ).toBeUndefined();
  expect(tokenMeaning(10)).toMatch(/not enough money/);
});

it('refuses malformed encodings', () => {
  expect(() => fromHex('abc')).toThrow(TypeError);
  expect(() => fromHex('zz')).toThrow(TypeError);
  expect(() => fromBase64Url('a+b=')).toThrow(TypeError);
});
