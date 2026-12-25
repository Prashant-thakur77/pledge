// The contract answers the same cases in contracts/registry/tests/checks.rs.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { type GovKey, checkIndiaQr, fromHex, parseIndiaQr, utf8 } from '../src/index.ts';

const { now, key, cases } = JSON.parse(
  readFileSync(new URL('../../../fixtures/checks.json', import.meta.url), 'utf8'),
) as {
  now: number;
  key: { kid: string; issuer: string; modulus: string; not_before: number; not_after: number };
  cases: { name: string; token: string; code: number }[];
};
const govKey: GovKey = {
  kid: utf8(key.kid),
  issuer: utf8(key.issuer),
  modulus: fromHex(key.modulus),
  not_before: BigInt(key.not_before),
  not_after: BigInt(key.not_after),
  test: false,
};
const keyOf = async (kid: string) => (kid === key.kid ? govKey : undefined);

it.each(cases)('$name: $code', async ({ token, code }) => {
  const answer = await checkIndiaQr(token, keyOf, now);
  expect(answer.ok ? 0 : answer.code).toBe(code);
});

it('says what a refused document claims, and trims what people paste', async () => {
  const altered = cases.find((c) => c.name === 'the signature of another invoice')!.token;
  expect(await checkIndiaQr(altered, keyOf, now)).toMatchObject({
    ok: false,
    code: 3,
    claims: { documentNumber: 'A/17', face: 11800050n },
  });
  const good = cases[0]!.token;
  expect(await checkIndiaQr(`\n ${good} `, keyOf, now)).toEqual({ ok: true, invoice: parseIndiaQr(good), test: false });
});
