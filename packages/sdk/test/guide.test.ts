import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { indiaKey, parseChave, parseIndiaQr, sha256, utf8 } from '../src/index.ts';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

it('derives keys the way the integration guide says', () => {
  const guide = read('docs/integrate.md');
  const prefix = (country: string) =>
    new RegExp(`\\| ${country}.*\\| SHA-256 of the text \`(\\w\\w:)\``).exec(guide)![1]!;
  const { irn, key } = parseIndiaQr(read('fixtures/in/nic_published_sample.jwt').trim());
  expect(sha256(utf8(prefix('Indian') + irn.toLowerCase()))).toEqual(key);
  expect(indiaKey(irn)).toEqual(key);
  const [chave] = /\b\d{44}\b/.exec(read('fixtures/keys.json'))!;
  expect(sha256(utf8(prefix('Brazilian') + chave))).toEqual(parseChave(chave!).key);
});

it('names the deployed registry in the guide', () => {
  expect(read('docs/integrate.md')).toContain(JSON.parse(read('deployments/testnet.json')).registry);
});
