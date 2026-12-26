// The site explains a refusal by its number. The numbers belong to the contracts, so both lists have to say the same.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { Meaning } from '@pledge/wallet';
import { explainCover, explainLender, explainNote, explainNotes, explainVault } from '../src/lib/market';

const codes = (contract: string) => {
  const source = readFileSync(new URL(`../../../contracts/${contract}/src/lib.rs`, import.meta.url), 'utf8');
  const list = /pub enum Error \{(.*?)\n\}/s.exec(source)?.[1] ?? '';
  return [...list.matchAll(/^\s+(\w+) = (\d+),$/gm)].map((m) => ({ name: m[1], code: Number(m[2]) }));
};

const tables: [contract: string, explain: Meaning, unseen: string[]][] = [
  // What only the constructor refuses, no visitor can meet.
  ['vault', explainVault, ['BadPolicy']],
  ['notes', explainNotes, []],
  ['note', explainNote, []],
  ['cover', explainCover, ['BadRules']],
  ['example-lender', explainLender, ['BadTerms']],
];

it.each(tables)('explains every refusal of the %s contract, and no other', (contract, explain, unseen) => {
  const known = codes(contract);
  expect(known.length).toBeGreaterThan(3);
  const without = known.filter(({ code }) => !explain(code)).map(({ name }) => name);
  expect(without).toEqual(unseen);
  // A note is a token as well, and tokens share the numbers from 100 on.
  const extra = Array.from({ length: 200 }, (_, code) => code).filter(
    (code) => explain(code) && !known.some((k) => k.code === code) && !(contract === 'note' && code >= 100),
  );
  expect(extra).toEqual([]);
});
