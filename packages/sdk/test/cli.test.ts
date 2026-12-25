import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { HELP, find, run } from '../src/cli.ts';
import { type GovKey, Status, TESTNET, fromHex, indiaKey, parseIndiaQr, toHex, utf8 } from '../src/index.ts';

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const {
  now,
  key: k,
  cases,
} = JSON.parse(read('fixtures/checks.json')) as {
  now: number;
  key: { kid: string; issuer: string; modulus: string; not_before: number; not_after: number };
  cases: { name: string; token: string; code: number }[];
};
const good = cases.find((c) => c.code === 0)!.token;
const chave = /\b\d{44}\b/.exec(read('fixtures/keys.json'))![0];
const irn = 'ab'.repeat(32);

/** A register that holds these invoices, by key, and remembers what it was asked. */
function register(held: Record<string, Status> = {}, test = false) {
  const asked: string[] = [];
  const gov: GovKey = {
    kid: utf8(k.kid),
    issuer: utf8(k.issuer),
    modulus: fromHex(k.modulus),
    not_before: BigInt(k.not_before),
    not_after: BigInt(k.not_after),
    test,
  };
  const reader = {
    record: async ({ key }: { key: Uint8Array }) => {
      asked.push(toHex(key));
      return {
        result: held[toHex(key)] === undefined ? undefined : { status: held[toHex(key)], level: 3, test_key: test },
      };
    },
    gov_key: async ({ kid }: { kid: Uint8Array }) => ({ result: toHex(kid) === toHex(utf8(k.kid)) ? gov : undefined }),
  } as unknown as Parameters<typeof find>[1];
  return { asked, reader };
}
const lines = async (args: string[], reader: Parameters<typeof find>[1], input = '') => {
  const out: string[] = [];
  return {
    end: await run(
      args,
      async () => input,
      reader,
      (l) => out.push(l),
    ),
    out,
  };
};

it('checks the signature of a QR code before it asks the register', async () => {
  const { asked, reader } = register({}, true);
  const { key, documentNumber } = parseIndiaQr(good);
  expect(await find(good, reader, now)).toMatchObject({
    answer: 'not registered',
    key: toHex(key),
    test: true,
    about: `${documentNumber}, 118000.50 INR, signed with a TEST key, so it is not a real invoice`,
  });
  const altered = cases.find((c) => c.code === 3)!.token;
  expect(await find(altered, reader, now)).toMatchObject({
    answer: 'refused',
    about: 'The government signature does not match this document.',
  });
  expect(asked).toEqual([toHex(key)]);
});

it('does not end well for an invoice with a TEST key, unless told to', async () => {
  const { reader } = register({ [irn]: Status.Registered }, true);
  const { out, end } = await lines(['--json', `key:${irn}`], reader);
  expect([JSON.parse(out[0]!), end]).toEqual([
    {
      invoice: `key:${irn.slice(0, 8)}…${irn.slice(-6)}`,
      answer: 'free',
      key: irn,
      about: 'registered with a TEST key, so it is not a real invoice',
      test: true,
      level: 3,
    },
    1,
  ]);
  expect((await lines(['--allow-test', `key:${irn}`], reader)).end).toBe(0);
  const real = await lines([`key:${irn}`], register({ [irn]: Status.Registered }).reader);
  expect(real).toEqual({ end: 0, out: [expect.stringMatching(/^free .* registered: a government signed it$/)] });
  expect((await lines(['--alow-test', irn], reader)).end).toBe(2);
});

it('says that a number alone proves nothing', async () => {
  const found = await find(irn, register().reader);
  expect(found).toMatchObject({ answer: 'not registered', about: expect.stringContaining('not proof') });
  expect(found).not.toHaveProperty('test');
});

it('never sends an IRN as it is, and takes a key only when told', async () => {
  const { asked, reader } = register({ [toHex(indiaKey(irn))]: Status.Pledged, [irn]: Status.Paid });
  expect((await find(irn.toUpperCase(), reader)).answer).toBe('financed');
  expect(asked).not.toContain(irn);
  expect((await find(`key:${irn}`, reader)).answer).toBe('closed');
});

it.each([
  [Status.Registered, 'free', 0],
  [Status.Pledged, 'financed', 1],
  [Status.PartiallyPaid, 'financed', 1],
  [Status.Paid, 'closed', 1],
  [Status.Disputed, 'disputed', 1],
  [Status.Released, 'closed', 1],
  [Status.Cancelled, 'closed', 1],
] as const)('status %i reads as %s and ends with %i', async (status, answer, end) => {
  const result = await lines([irn], register({ [toHex(indiaKey(irn))]: status }).reader);
  expect(result.out[0]).toMatch(new RegExp(`^${answer} +abab`));
  expect(result.end).toBe(end);
});

it('reads a list, one invoice per line, and ends with the worst answer', async () => {
  const { reader } = register({ [toHex(indiaKey(irn))]: Status.Pledged });
  const { end, out } = await lines(['--json'], reader, `${chave}\n\n  ${irn}\nnonsense\n`);
  expect(out.map((l) => JSON.parse(l).answer)).toEqual(['not registered', 'financed', 'refused']);
  expect(end).toBe(1);
});

it('says so when nobody answers, and explains itself', async () => {
  const dead = {
    record: async () => {
      throw new Error('fetch failed');
    },
  } as unknown as Parameters<typeof find>[1];
  expect(await lines([irn], dead)).toMatchObject({ end: 2, out: [expect.stringMatching(/^no answer .*Try again/)] });
  expect(await lines(['--help'], dead)).toEqual({ end: 0, out: [HELP] });
  expect(await lines([], dead)).toEqual({ end: 2, out: [HELP] });
});

it('knows the address of the deployed register', () => {
  const deployed = JSON.parse(read('deployments/testnet.json')) as { registry: string; passphrase: string };
  expect([TESTNET.contractId, TESTNET.networkPassphrase]).toEqual([deployed.registry, deployed.passphrase]);
});

it('says what it can read when a text is none of it', async () => {
  const about = async (text: string) => (await find(text, register({}).reader)).about;
  expect(await about('hello')).toBe(
    'This is not a signed QR text, an IRN (64 characters, 0-9 and a-f) or an access key (44 digits).',
  );
  // Somebody who left out one digit gets the closer answer.
  expect(await about('3'.repeat(43))).toMatch(/^An access key has 44 digits\./);
});
