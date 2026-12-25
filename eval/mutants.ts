// Breaks the contracts in every small way that cargo-mutants knows, one at a
// time, and counts how many of those bugs the tests notice.
// Usage: node eval/mutants.ts [package ...]
// Packages that are not named keep the numbers of their last run. The result
// says how long each took. The copies it builds go to $MUTANTS_DIR, or .local/mutants.
// Needs cargo-mutants.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { root, writeResult } from '../scripts/lib/net.ts';

const PACKAGES = [
  'pledge-crypto',
  'pledge-registry',
  'pledge-kit',
  'pledge-passport',
  'pledge-cover',
  'pledge-vault',
  'pledge-note',
  'pledge-notes',
  'price-guard',
  'pledge-local-pay',
  'agent-account',
  'pq-account',
  'example-lender',
];
/** Shared code has no tests of its own. Its users test it, and the register's tests play with the example. */
const TESTED_BY: Record<string, string[]> = {
  'pledge-kit': ['pledge-passport', 'pledge-cover', 'pledge-vault', 'pledge-note', 'pledge-local-pay'],
  'example-lender': ['pledge-registry'],
};
const JOBS = process.env.MUTANTS_JOBS ?? '3';

/**
 * Changes that no test can notice, because the changed code gives the same answer. The place alone would excuse
 * another change once a line is added above it, so the line must also still hold `code`.
 */
const SAME: { file: string; change: RegExp; code: RegExp; why: string }[] = [
  {
    file: 'contracts/crypto/src/b64url.rs',
    change: /:(40:23|41:23|42:23|58:40|60:35): replace \| with \^/,
    code: /<< \d \| \w/,
    why: 'The two halves of a byte share no bit, so OR and XOR give the same byte.',
  },
  {
    file: 'contracts/crypto/src/b64url.rs',
    change: /:51:19: replace \| with \^/,
    code: /if \(a \| b \| d\) & 0xc0 != 0/,
    why: 'Two characters outside the alphabet at the end cancel out here, but leave spare bits, which are refused with the same error.',
  },
  {
    file: 'contracts/crypto/src/json_min.rs',
    change: /:253:54: replace > with >=/,
    code: /decimals\.is_none\(\) && int_digits > 0/,
    why: 'A number that starts with a point has no whole digits, and is refused with the same error a few lines later.',
  },
  {
    file: 'contracts/crypto/src/rs256.rs',
    change: /:(41|50):22: replace < with <=/,
    code: /&& signature < n$/,
    why: 'A signature equal to the modulus is zero modulo it, and zero never matches an encoded hash.',
  },
  {
    file: 'contracts/crypto/src/rs256.rs',
    change: /:163:33: replace \| with \^/,
    code: /one\[i\] << 1 \| if i == 0/,
    why: 'The shifted limb and the bit carried into it share no bit.',
  },
  {
    file: 'contracts/crypto/src/rs256.rs',
    change: /:165:18: replace \|\| with &&/,
    code: /if carry \|\| !less\(&r2, &n\)/,
    why: 'Skipping this subtraction leaves a number with the same remainder, and the last product reduces it.',
  },
  {
    file: 'contracts/registry/src/lib.rs',
    change: /:396:42: replace \+ with \*/,
    code: /set_from\(&env, kind, id \+ 1\)/,
    why: 'The proposal that ran is deleted in the same call, so it cannot run again whether or not its own number is allowed.',
  },
  {
    file: 'contracts/passport/src/lib.rs',
    change: /:(177:29|190:33|195:34|213:33): replace match guard/,
    code: /Status::\w+ if !seen\.(done|disputed) =>/,
    why: 'The step is recorded only if it changes what was seen, and a step seen before changes nothing.',
  },
  {
    file: 'contracts/kit/src/token.rs',
    change: /:188:15: replace > with >=/,
    code: /if amount > 0/,
    why: 'Taking nothing from an allowance stores it again unchanged.',
  },
];

interface Outcome {
  summary: 'CaughtMutant' | 'MissedMutant' | 'Timeout' | 'Unviable' | 'Success';
  scenario: 'Baseline' | { Mutant: { name: string; file: string } };
}
interface Result {
  bugs: number;
  noticed: number;
  unnoticed: string[];
  same: { change: string; why: string }[];
  did_not_compile: number;
  minutes: number;
  commit: string;
}

const named = process.argv.slice(2);
for (const name of named)
  if (!PACKAGES.includes(name)) throw new Error(`unknown package: ${name}. One of ${PACKAGES.join(', ')}`);
const dir = process.env.MUTANTS_DIR ?? `${root}.local/mutants`;
const [copy, tmp] = [`${dir}/repo`, `${dir}/tmp`];
mkdirSync(tmp, { recursive: true });
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
// A clean copy, so that build output and local files are not copied for every job.
if (existsSync(copy)) git('-C', copy, 'pull', '-q', '--ff-only');
else git('clone', '-q', root, copy);
const commit = git('-C', copy, 'rev-parse', 'HEAD');

/** The line that a change names, such as `contracts/kit/src/token.rs:188:15: replace > with >=`. */
const lineOf = (path: string, change: string) =>
  readFileSync(`${copy}/${path}`, 'utf8').split('\n')[Number(change.slice(path.length + 1).split(':')[0]) - 1] ?? '';

const file = `${root}eval/results/mutants.json`;
const packages: Record<string, Result> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).packages : {};
let version = '';
for (const name of named.length ? named : PACKAGES) {
  const out = `${dir}/${name}`;
  rmSync(out, { recursive: true, force: true });
  const from = Date.now();
  const run = spawnSync(
    'cargo',
    [
      'mutants',
      '-p',
      name,
      '-j',
      JOBS,
      '-o',
      out,
      '--no-shuffle',
      '--timeout',
      '300',
      ...(TESTED_BY[name] ?? []).flatMap((p) => ['--test-package', p]),
    ],
    {
      // Without debug information the test programs link several times faster.
      cwd: copy,
      stdio: 'inherit',
      env: { ...process.env, TMPDIR: tmp, CARGO_PROFILE_DEV_DEBUG: '0', CARGO_PROFILE_TEST_DEBUG: '0' },
    },
  );
  // 0: all noticed, 2: some were not, 3: some made the tests hang.
  if (![0, 2, 3].includes(run.status ?? -1)) throw new Error(`cargo mutants stopped with ${run.status}`);
  const report = JSON.parse(readFileSync(`${out}/mutants.out/outcomes.json`, 'utf8')) as {
    cargo_mutants_version: string;
    outcomes: Outcome[];
  };
  version = report.cargo_mutants_version;
  const result: Result = { bugs: 0, noticed: 0, unnoticed: [], same: [], did_not_compile: 0, minutes: 0, commit };
  for (const { summary, scenario } of report.outcomes) {
    if (scenario === 'Baseline') continue;
    const change = scenario.Mutant.name;
    if (summary === 'Unviable') {
      result.did_not_compile++;
      continue;
    }
    // A test that hangs fails, so the bug was noticed.
    if (summary === 'CaughtMutant' || summary === 'Timeout') {
      result.bugs++;
      result.noticed++;
      continue;
    }
    const { file: at } = scenario.Mutant;
    const same = SAME.find((s) => at === s.file && s.change.test(change) && s.code.test(lineOf(at, change)));
    if (same) {
      result.same.push({ change, why: same.why });
      continue;
    }
    result.bugs++;
    result.unnoticed.push(change);
  }
  result.minutes = Math.round((Date.now() - from) / 60_000);
  packages[name] = result;
  console.log(`${name}: ${result.noticed} of ${result.bugs} noticed`);
  for (const change of result.unnoticed) console.log(`  not noticed: ${change}`);
  const all = Object.values(packages);
  const sum = (f: (r: Result) => number) => all.reduce((n, r) => n + f(r), 0);
  writeResult('mutants', {
    cargo_mutants: version,
    bugs: sum((r) => r.bugs),
    noticed: sum((r) => r.noticed),
    same: sum((r) => r.same.length),
    did_not_compile: sum((r) => r.did_not_compile),
    packages,
  });
}
