// Usage: pnpm agent [--invoices fixtures/batch.json] [--api URL] [--budget 0.01]
//                   [--take USDC] [--min-level 3] [--out memo.md]
// It makes its own key on the first run and gets test money for it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Keypair } from '@stellar/stellar-sdk';
import type { Application } from './decide.ts';
import { memo } from './memo.ts';
import { type Outcome, Underwriter } from './underwrite.ts';

const root = new URL('../../../', import.meta.url).pathname;
if (existsSync(`${root}.env`)) process.loadEnvFile(`${root}.env`);
const { values: o } = parseArgs({
  // pnpm passes its own separator on.
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: {
    invoices: { type: 'string', default: `${root}fixtures/batch.json` },
    api: { type: 'string', default: process.env.PLEDGE_API ?? 'https://pledge.prashantthakur.dev' },
    budget: { type: 'string', default: '0.01' },
    take: { type: 'string', default: '0' },
    'min-level': { type: 'string', default: '3' },
    out: { type: 'string' },
  },
});

function key(): Keypair {
  if (process.env.AGENT_SECRET) return Keypair.fromSecret(process.env.AGENT_SECRET);
  const file = `${root}.local/agent-key`;
  if (!existsSync(file)) {
    mkdirSync(`${root}.local`, { recursive: true });
    writeFileSync(file, Keypair.random().secret(), { mode: 0o600 });
  }
  return Keypair.fromSecret(readFileSync(file, 'utf8').trim());
}

const batch = JSON.parse(readFileSync(o.invoices, 'utf8')) as Application[];
const api = o.api.replace(/\/$/, '');
const signer = key();
console.error(`Agent ${signer.publicKey()} may spend ${o.budget} USDC on checks and ${o.take} USDC on advances.`);
const agent = await Underwriter.start({
  api,
  key: signer,
  checkBudget: Number(o.budget),
  advanceBudget: Number(o.take),
  rules: { minLevel: Number(o['min-level']), minDays: 7, maxLateShare: 0.25 },
});
if (Number(o.take) > 0) {
  // MOCK: the demo seller makes an offer, so that there is something to take.
  const offer = (await (await fetch(`${api}/api/demo/offer`, { method: 'POST' })).json()) as {
    success: boolean;
    error?: string;
    seller: string;
    document: string;
  };
  if (offer.success)
    batch.push({
      name: 'Fresh offer from the demo seller',
      seller: offer.seller,
      document: offer.document,
      advance: 2,
    });
  else console.error(`The demo seller made no offer: ${offer.error}`);
}
const outcomes: Outcome[] = [];
for (const application of batch) {
  const outcome = await agent.run(application);
  console.error(`${outcome.decision.accept ? 'accept ' : 'decline'}  ${application.name}`);
  outcomes.push(outcome);
}
const text = memo(outcomes, agent.spent);
if (o.out) writeFileSync(o.out, text);
else console.log(`\n${text}`);
