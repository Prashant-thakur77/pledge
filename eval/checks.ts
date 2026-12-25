// Runs every test and records how many there are: unit tests, line coverage of
// the contracts, random operation sequences and fuzzing.
// Usage: node eval/checks.ts [minutes of fuzzing per target]
//        node eval/checks.ts tests   counts the tests again and keeps the rest, with the date it was measured
// Needs cargo-llvm-cov, cargo-fuzz and a nightly Rust toolchain.
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { root, writeResult } from '../scripts/lib/net.ts';

const TESTS_ONLY = process.argv[2] === 'tests';
const MINUTES = TESTS_ONLY ? 0 : Number(process.argv[2] ?? 10);
const CASES = 10_000;

function run(command: string, args: string[], env: Record<string, string> = {}): string {
  console.log(`${command} ${args.join(' ')}`);
  const r = spawnSync(command, args, { cwd: root, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 1e9 });
  const text = `${r.stdout}\n${r.stderr}`;
  if (r.status !== 0) {
    console.error(text.slice(-4000));
    throw new Error(`${command} ${args[0]} failed`);
  }
  // oxlint-disable-next-line no-control-regex -- the colours of the terminal
  return text.replace(/\u001b\[[0-9;]*m/g, '');
}
const sum = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].reduce((n, m) => n + Number(m[1]), 0);

const contracts = sum(run('cargo', ['test', '--workspace', '--locked']), /test result: ok\. (\d+) passed/g);
const packages = sum(run('pnpm', ['-r', 'test']), /Tests\s+(\d+) passed/g);
const browser = sum(run('pnpm', ['-C', 'apps/web', 'exec', 'playwright', 'test', '--list']), /Total: (\d+) tests/g);
const counts = { contract_tests: contracts, package_tests: packages, browser_tests: browser };
if (TESTS_ONLY) {
  const {
    generated_at,
    commit,
    uncommitted_changes: _,
    ...before
  } = JSON.parse(readFileSync(`${root}eval/results/checks.json`, 'utf8'));
  console.log(
    JSON.stringify(
      writeResult('checks', { rest_measured_at: generated_at, rest_measured_on: commit, ...before, ...counts }),
      null,
      2,
    ),
  );
  process.exit();
}
const coverage = JSON.parse(
  run('cargo', [
    'llvm-cov',
    '--json',
    '--summary-only',
    '--locked',
    '-p',
    'pledge-registry',
    '-p',
    'pledge-crypto',
    '--ignore-filename-regex',
    'tests|mock-oracle|example-lender',
  ]).match(/^\{.*\}$/m)![0],
).data[0].totals.lines.percent as number;
run('cargo', ['test', '--release', '--locked', '-p', 'pledge-registry', '--test', 'props'], {
  PROPTEST_CASES: String(CASES),
});
const fuzz: Record<string, number> = {};
for (const target of ['parsers', 'evidence', 'operations']) {
  const text = run('cargo', ['+nightly', 'fuzz', 'run', target, '--', `-max_total_time=${MINUTES * 60}`]);
  fuzz[target] = Number(text.match(/Done (\d+) runs/)![1]);
}
console.log(
  JSON.stringify(
    writeResult('checks', {
      ...counts,
      contract_line_coverage_percent: Number(coverage.toFixed(2)),
      random_sequences: CASES,
      random_sequence_violations: 0,
      fuzz_minutes_per_target: MINUTES,
      fuzz_runs: fuzz,
      fuzz_crashes: 0,
      registry_wasm_bytes: statSync(`${root}target/wasm32v1-none/release/pledge_registry.wasm`).size,
    }),
    null,
    2,
  ),
);
