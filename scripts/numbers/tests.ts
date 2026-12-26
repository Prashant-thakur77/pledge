// What the tests, the races and the long runs found.
import {
  checks,
  clerk,
  hidden,
  hiddenSale,
  latency,
  lenders,
  mutants,
  passkey,
  race,
  replay,
  soak,
  x402,
} from './results.ts';
import { type Blocks, explorer, n, pct, table, tx } from './write.ts';

/** The slowest race took this many seconds to send. */
export const within = Math.ceil(Math.max(...race.runs.map((r: { sent_within_ms: number }) => r.sent_within_ms)) / 1000);

export const testBlocks: Blocks = {
  checks: () =>
    `${checks.contract_tests} contract tests, ${checks.package_tests} tests of the packages and services, and ${checks.browser_tests} browser tests. ` +
    `${checks.contract_line_coverage_percent}% of the contract’s lines are covered. ${n(checks.random_sequences)} random operation sequences broke no invariant. ` +
    `The fuzzer found no crash in ${n(checks.fuzz_runs.operations)} runs of contract operations, ${n(checks.fuzz_runs.evidence)} of whole documents and ${n(checks.fuzz_runs.parsers)} of the parsers alone. ` +
    `We also broke the contracts on purpose, ${n(mutants.bugs)} times, one small bug at a time. The tests noticed ${mutants.noticed === mutants.bugs ? 'every bug' : `${n(mutants.noticed)} of them`}.`,
  mutants: () => {
    type Bugs = { bugs: number; noticed: number; unnoticed: string[]; same: { change: string; why: string }[] };
    const all = Object.entries(mutants.packages as Record<string, Bugs>);
    const missed = all.flatMap(([, r]) => r.unnoticed);
    const reasons = [...new Set(all.flatMap(([, r]) => r.same.map((s) => s.why)))];
    return (
      `${n(mutants.bugs)} small bugs were put into the contracts, one at a time: a comparison turned around, a step left out, a sum made a product. ` +
      `The tests noticed ${mutants.noticed === mutants.bugs ? 'every one' : n(mutants.noticed)}. A bug that makes the code run without end counts as noticed.\n\n` +
      table(
        ['Contract', 'Bugs put in', 'Noticed'],
        all.map(([name, r]) => [`\`${name}\``, n(r.bugs), n(r.noticed)]),
      ) +
      (missed.length ? `\n\nNot noticed: ${missed.map((m) => `\`${m}\``).join(', ')}.` : '') +
      (reasons.length === 0
        ? ''
        : `\n\nAnother ${n(mutants.same)} changes are not in the table, because the changed code does the same thing and no test could tell:\n\n${reasons.map((why) => `- ${why}`).join('\n')}`)
    );
  },
  bugs_line: () =>
    `We put ${n(mutants.bugs)} small bugs into the contracts, one at a time, and the tests noticed ${mutants.noticed === mutants.bugs ? 'every one' : n(mutants.noticed)}. Another ${n(mutants.same)} changes made no difference to what the code does.`,
  race: () => {
    interface Entry {
      outcome: string;
      ledger: number;
      hash: string;
    }
    interface Run {
      sent_within_ms: number;
      ledgers: number[];
      advance_usdc: number;
      paid: number;
      refused: number;
      entries: Entry[];
    }
    return (
      table(
        ['Race', 'Sent within', 'Ledgers', 'Paid', 'Refused', 'The payment that won'],
        (race.runs as Run[]).map((r, i) => [
          i + 1,
          `${(r.sent_within_ms / 1000).toFixed(1)} s`,
          r.ledgers.map(n).join(' and '),
          r.paid,
          r.refused,
          tx(r.entries.find((e) => e.outcome === 'PLEDGED')!.hash),
        ]),
      ) +
      `\n\nTogether the lenders offered ${race.offered_usdc.toFixed(2)} USDC, and the seller got ${race.moved_usdc.toFixed(2)}. A refused lender paid only the network fee, at most ${race.highest_fee_of_a_refusal_xlm.toFixed(4)} XLM.`
    );
  },
  race_line: () =>
    `${race.lenders} lenders sent money for one invoice within ${within} seconds, ${race.races} times over. Each time one was accepted and ${race.lenders - 1} were refused, and no refused lender lost its money.`,
  soak: () =>
    `${n(soak.cycles)} full cycles by ${soak.accounts} accounts in ${soak.minutes} minutes: ${n(soak.transactions)} transactions and ${n(soak.refused_total)} calls that the contract had to refuse. ` +
    `The record was compared with the expected one ${n(soak.record_checks)} times. Broken invariants: ${soak.violations}. Cycles cut short by network errors: ${soak.incomplete}.`,
  latency: () =>
    table(
      ['Step', 'p50', 'p95'],
      (
        [
          ['register', 'Register the invoice'],
          ['offer', 'Offer it'],
          ['finance', 'Finance it'],
          ['total', 'All three'],
        ] as const
      ).map(([k, name]) => [name, `${latency[k].p50} s`, `${latency[k].p95} s`]),
    ) + `\n\n${n(latency.runs)} runs on testnet, ${latency.at_once} at a time, ${latency.failed} failed.`,
  replay: () =>
    table(
      ['Step', 'The contract answers', 'Transaction'],
      replay.steps.map((s: { step: string; outcome: string; hash: string }) => [
        s.step,
        `\`${s.outcome}\``,
        tx(s.hash),
      ]),
    ),
  lenders: () =>
    table(
      ['Step', 'Result', 'Transaction'],
      lenders.steps.map((s: { step: string; outcome: string; hash: string }) => [
        s.step,
        `\`${s.outcome}\``,
        tx(s.hash),
      ]),
    ),
  hidden_sale: () =>
    table(
      ['Step', 'Result', 'Transaction'],
      hiddenSale.steps.map((s: { step: string; outcome: string; hash: string }) => [
        s.step,
        `\`${s.outcome}\``,
        tx(s.hash),
      ]),
    ),
  with_without: () => {
    const [a, b] = ['without', 'with'].map((part) =>
      lenders.steps.filter((s: { part: string }) => s.part === part),
    ) as {
      outcome: string;
      hash: string;
    }[][];
    const linked = (what: string, s: { hash: string }) => `[${what}](${explorer('tx', s.hash)})`;
    const paid = (s: { hash: string }) => linked(`paid ${lenders.with.paid_usdc.toFixed(3)} USDC`, s);
    return table(
      ['Two copies of one lending app', 'App A', 'App B', 'Paid for one invoice'],
      [
        [
          'Checks the signature, keeps its own list',
          paid(a![0]!),
          paid(a![1]!),
          `**${lenders.without.paid_usdc.toFixed(3)} USDC**`,
        ],
        [
          'Also takes the invoice in the register',
          paid(b![0]!),
          linked(`refused, \`${b![1]!.outcome}\``, b![1]!),
          `**${lenders.with.paid_usdc.toFixed(3)} USDC**`,
        ],
      ],
    );
  },
  agent: () =>
    table(
      ['Application', 'Decision', 'Reason', 'Payment'],
      x402.applications.map((a: { name: string; accepted: boolean; reason: string; payment?: string }) => [
        a.name,
        a.accepted ? 'Accept' : 'Decline',
        a.reason,
        a.payment ? tx(a.payment) : 'None needed',
      ]),
    ),
  passkey: () =>
    table(
      ['Step', 'Seconds', 'Transaction'],
      passkey.steps.map((s: { step: string; seconds: number; hash: string }) => [
        s.step,
        s.seconds.toFixed(1),
        tx(s.hash),
      ]),
    ),
  clerk: () =>
    table(
      ['Who', 'Step', 'Result', 'Transaction'],
      clerk.steps.map((s: { who: string; step: string; outcome: string; hash?: string }) => [
        s.who,
        s.step,
        s.outcome,
        s.hash ? tx(s.hash) : 'None. The call was stopped before it was sent',
      ]),
    ) + `\n\nThe account's error code for the refusal was ${clerk.refusal_code}: no rule covers this call.`,
  private: () => {
    const { cost, proof, browser } = hidden;
    const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
    return (
      table(
        ['', 'With a proof', 'With the QR code'],
        [
          [
            'Instructions',
            `${n(cost.by_proof.instructions)}, ${cost.by_proof_percent_of_limit}% of the limit`,
            `${n(cost.by_qr_code.instructions)}, ${pct((cost.by_qr_code.instructions / cost.instruction_limit) * 100)}`,
          ],
          ['Network fee', `${cost.by_proof.fee_xlm.toFixed(4)} XLM`, `${cost.by_qr_code.fee_xlm.toFixed(4)} XLM`],
          [
            'Transaction size',
            `${n(cost.by_proof.transaction_bytes)} bytes, ${n(proof.bytes)} of them the proof`,
            `${n(cost.by_qr_code.transaction_bytes)} bytes`,
          ],
          [
            'Making it in a desktop browser',
            `${sec(browser.one_thread.first.total_ms)} the first time, ${sec(browser.one_thread.second.total_ms)} after that; about ${browser.one_thread.renderer_peak_mb} MB of memory`,
            'At once',
          ],
        ],
      ) + `\n\nThe browser times are from ${browser.processor}, on one thread. We have not measured a phone.`
    );
  },
  private_steps: () =>
    table(
      ['Step', 'Result', 'Transaction'],
      hidden.steps.map((x: { step: string; outcome: string; hash?: string }) => [
        x.step,
        `\`${x.outcome}\``,
        x.hash ? tx(x.hash) : 'None',
      ]),
    ),
};
