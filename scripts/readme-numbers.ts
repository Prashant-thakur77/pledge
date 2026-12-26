// Writes every measured number in the documents from eval/results. A document
// marks the place with <!-- numbers:NAME --> and <!-- /numbers -->, and
// scripts/numbers/ holds what goes there.
// Usage: node scripts/readme-numbers.ts [--check] [another document ...]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { bars, heatmap, tradeoff } from './lib/charts.ts';
import { root } from './lib/root.ts';
import { contractBlocks } from './numbers/contracts.ts';
import { feb, fraudBlocks, KINDS, SYSTEMS } from './numbers/fraud.ts';
import { marketBlocks } from './numbers/market.ts';
import { overviewBlocks } from './numbers/overview.ts';
import { costs, fraud } from './numbers/results.ts';
import { testBlocks } from './numbers/tests.ts';
import { type Blocks, n, OPERATIONS, ranOn } from './numbers/write.ts';

const blocks: Blocks = { ...contractBlocks, ...fraudBlocks, ...testBlocks, ...marketBlocks, ...overviewBlocks };

const DOCUMENTS = [
  'README.md',
  'docs/evaluation.md',
  'docs/auth.md',
  'docs/integrate.md',
  'docs/mainnet.md',
  'docs/soroswap.md',
  'docs/market.md',
  'docs/cover.md',
  'docs/notes-and-vault.md',
  'docs/privacy.md',
  'docs/extras.md',
  'docs/contracts.md',
  'docs/threat-model.md',
  ...process.argv.slice(2).filter((a) => !a.startsWith('--')),
];
const check = process.argv.includes('--check');
let outdated = 0;
for (const path of DOCUMENTS) {
  const old = readFileSync(root + path, 'utf8');
  const text = old.replace(
    /(<!-- numbers:(\w+) -->\n)[\s\S]*?(<!-- \/numbers -->)/g,
    (_, open: string, name: string, close: string) => {
      const block = blocks[name];
      if (!block) throw new Error(`${path}: there is no block called ${name}`);
      // Older runs called the financiers factors.
      return `${open}${block().replace(/\bFactor (?=[AB]\b)/g, 'Financier ')}\n${close}`;
    },
  );
  if (text === old) continue;
  outdated++;
  if (check) console.error(`${path} does not match eval/results. Run pnpm readme:numbers.`);
  else writeFileSync(root + path, text);
}
// The README's charts, drawn from the same results.
const charts: Record<string, string> = {
  'fraud-tradeoff': tradeoff(
    SYSTEMS.map(([id, name]) => ({
      id,
      name,
      caught: feb.systems[id].caught_percent,
      stopped: feb.systems[id].false_block_percent,
      ours: id.startsWith('pledge'),
    })),
    `Fraud caught and honest requests stopped, February 2024 (${n(feb.requests)} requests)`,
    'Source: eval/results/fraud.json, written by eval/fraud/run.sh',
  ),
  'fraud-by-kind': heatmap(
    KINDS.map(([id, name]) => ({ name, values: SYSTEMS.map(([s]) => feb.systems[s].by_kind[id].percent) })),
    SYSTEMS.map(([id, name]) => ({ name, ours: id.startsWith('pledge') })),
    `Share of each kind of fraud caught (${n(fraud.frauds_per_kind)} of each)`,
    'Source: eval/results/fraud.json. Darker is more caught.',
  ),
  'operation-costs': bars(
    Object.entries(OPERATIONS).map(([id, name]) => ({
      name,
      value: costs.operations[id].percent_of_limit,
      label: `${costs.operations[id].percent_of_limit}% · ${costs.operations[id].fee_xlm.toFixed(4)} XLM`,
      ours: id === 'register_india',
    })),
    Math.max(...Object.keys(OPERATIONS).map((id) => costs.operations[id].percent_of_limit)),
    "Share of one transaction's instruction limit, and the fee, on testnet",
    `Source: eval/results/costs.json, ${ranOn(costs)}`,
  ),
};
for (const [name, svg] of Object.entries(charts)) {
  const path = `docs/images/charts/${name}.svg`;
  if (existsSync(root + path) && readFileSync(root + path, 'utf8') === svg) continue;
  outdated++;
  if (check) console.error(`${path} does not match eval/results. Run pnpm readme:numbers.`);
  else {
    mkdirSync(`${root}docs/images/charts`, { recursive: true });
    writeFileSync(root + path, svg);
  }
}
console.log(check ? `${outdated} documents out of date` : `${outdated} documents updated`);
process.exit(check && outdated ? 1 : 0);
