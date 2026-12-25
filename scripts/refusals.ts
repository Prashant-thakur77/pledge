// Saves why each refused transaction was refused. The public explorers only show "failed", and an RPC server
// keeps the contract's own answer for about a week. What is saved already stays, so run this after every new recording.
// Usage: node scripts/refusals.ts
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { rpc } from '@stellar/stellar-sdk';
import { codeOf, refusalsIn } from './lib/refusals.ts';

const results = new URL('../eval/results/', import.meta.url);
const file = new URL('refusals.json', results);
const server = new rpc.Server('https://soroban-testnet.stellar.org');
interface Saved {
  hash: string;
  ledger: number;
  code: number;
  outcome: string;
  from: string;
  event: string;
}
const saved = new Map<string, Saved>(
  existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')).refusals as Saved[]).map((r) => [r.hash, r]) : [],
);

const lost: string[] = [];
for (const r of refusalsIn(results, readdirSync(results))) {
  if (saved.has(r.hash)) continue;
  const tx = await server.getTransaction(r.hash);
  const answer = tx.status === 'FAILED' ? codeOf(tx) : undefined;
  if (tx.status !== 'FAILED' || !answer) {
    lost.push(`${r.from} ${r.hash}: ${tx.status}`);
    continue;
  }
  saved.set(r.hash, {
    hash: r.hash,
    ledger: tx.ledger,
    code: answer.code,
    outcome: r.outcome,
    from: r.from,
    event: answer.event.toXdr('base64'),
  });
}
const refusals = [...saved.values()].sort((a, b) => a.ledger - b.ledger || a.hash.localeCompare(b.hash));
writeFileSync(
  file,
  `${JSON.stringify(
    {
      generated_at: new Date().toISOString(),
      network: 'testnet',
      what: 'The answer of the contract in each refused transaction, read from the diagnostic events of a public RPC server. `event` is the event as the server returned it.',
      not_kept: lost.length,
      refusals,
    },
    null,
    1,
  )}\n`,
);
console.log(
  `${refusals.length} refusals saved${lost.length ? `, ${lost.length} are older than what the server keeps:\n  ${lost.join('\n  ')}` : ''}`,
);
