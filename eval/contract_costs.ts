// What the calls of the contracts around the register cost, from the tests that
// run every contract compiled, and how large each contract is.
// Usage: stellar contract build && node eval/contract_costs.ts
import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { root, writeResult } from '../scripts/lib/net.ts';

/** What one transaction may use on testnet. */
const LIMITS = { instructions: 400_000_000, memory_bytes: 41_943_040, entries: 400 };
const BUILT = ['pledge_note', 'pledge_notes', 'pledge_vault', 'pledge_passport', 'pledge_cover', 'pledge_local_pay'];

const run = spawnSync(
  'cargo',
  [
    'test',
    '--locked',
    '-p',
    'pledge-notes',
    '-p',
    'pledge-vault',
    '-p',
    'pledge-cover',
    '--test',
    'compiled',
    '--',
    '--ignored',
    '--nocapture',
  ],
  { cwd: root, encoding: 'utf8', maxBuffer: 1e8 },
);
if (run.status !== 0) {
  console.error(`${run.stdout}\n${run.stderr}`.slice(-4000));
  process.exit(1);
}
const calls = [
  ...run.stdout.matchAll(/COST (.+?): instructions=(\d+) memory_bytes=(\d+) entries_read=(\d+) entries_written=(\d+)/g),
].map(([, call, ...values]) => {
  const [instructions, memory_bytes, entries_read, entries_written] = values.map(Number) as [
    number,
    number,
    number,
    number,
  ];
  return {
    call: call!,
    instructions,
    percent_of_limit: Number(((instructions / LIMITS.instructions) * 100).toFixed(1)),
    memory_bytes,
    entries_read,
    entries_written,
  };
});
if (!calls.length) throw new Error('the tests printed no costs');
writeResult('contract_costs', {
  measured_in: 'the test environment, with the register and every other contract compiled',
  limits: LIMITS,
  calls,
  wasm_bytes: Object.fromEntries(
    BUILT.map((name) => [name, statSync(`${root}target/wasm32v1-none/release/${name}.wasm`).size]),
  ),
});
for (const c of calls)
  console.log(`${c.call.padEnd(52)} ${c.instructions.toLocaleString('en-US').padStart(12)}  ${c.percent_of_limit}%`);
