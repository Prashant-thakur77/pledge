// Writes every measured number in the documents from eval/results. A document
// marks the place with <!-- numbers:NAME --> and <!-- /numbers -->.
// Usage: node scripts/readme-numbers.ts [--check]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { bars, heatmap, tradeoff } from './lib/charts.ts';
import { root } from './lib/root.ts';

const load = (name: string) => JSON.parse(readFileSync(`${root}eval/results/${name}.json`, 'utf8'));
const d = JSON.parse(readFileSync(`${root}deployments/testnet.json`, 'utf8'));
const [
  fraud,
  soak,
  latency,
  sample,
  costs,
  rs256,
  replay,
  x402,
  passkey,
  lend,
  indexer,
  dataset,
  keys,
  checks,
  site,
  clerk,
  nv,
  acc,
  accLocal,
  nm,
  lp,
  cv,
  calls,
  hidden,
  guard,
] = [
  'fraud',
  'soak',
  'latency',
  'testnet_sample',
  'costs',
  'rs256_cost',
  'replay',
  'x402',
  'passkey',
  'two_lenders',
  'indexer',
  'dataset',
  'access_keys',
  'checks',
  'lighthouse',
  'clerk',
  'notes_vault',
  'accounts_testnet',
  'accounts',
  'note_market',
  'local_pay',
  'cover',
  'contract_costs',
  'private_register',
  'price_guard',
].map(load);
const wasm = load('wasm_match');
const built = load('signed_build');
const mutants = load('mutants');
const race = load('race');
const refusals = load('refusals');
const giftCity = JSON.parse(readFileSync(`${root}eval/sources/gift_city.json`, 'utf8'));
/** The slowest race took this many seconds to send. */
const within = Math.ceil(Math.max(...race.runs.map((r: { sent_within_ms: number }) => r.sent_within_ms)) / 1000);
/** Whether the code on the ledger is this repository's build; tokens and oracles are other people's contracts. */
const codeOf = (id: string) => {
  const r = wasm.contracts.find((c: { contract: string }) => c.contract === id);
  return !r
    ? "another party's contract"
    : r.same
      ? `same as \`${r.wasm}\` built here`
      : r.proposed
        ? `the version before \`${r.wasm}\` built here, which waits its two days`
        : `**differs** from \`${r.wasm}\``;
};
const pqAck = acc.steps.find((s: { outcome: string }) => s.outcome === 'ACKNOWLEDGED');
const refusedSteps = (steps: { outcome: string }[]) => steps.filter((s) => s.outcome.startsWith('REFUSED')).length;

const n = (x: number) => x.toLocaleString('en-US');
const pct = (x: number) => `${Number(x.toFixed(1))}%`;
const explorer = (kind: string, id: string) => `https://stellar.expert/explorer/testnet/${kind}/${id}`;
const tx = (hash: string) => `[${hash.slice(0, 8)}](${explorer('tx', hash)})`;
const contract = (id: string) => `[\`${id}\`](${explorer('contract', id)})`;
const table = (head: string[], rows: (string | number)[][]) =>
  [head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n');

const swapSteps = (steps: { step: string; outcome: string; hash: string; fee_stroops: number }[]) =>
  table(
    ['Step', 'Result', 'Fee (XLM)', 'Transaction'],
    steps.map((s) => [s.step, `\`${s.outcome}\``, (s.fee_stroops / 1e7).toFixed(4), tx(s.hash)]),
  );
const minute = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
interface Upgrade {
  wasm_hash: string;
  replaces: string;
  ready_at: string;
  propose_tx: string;
  execute_tx?: string;
  executed_at?: string;
}
const upgrades: Upgrade[] = d.upgrades;
type Run = { generated_at: string; network?: string; wasm_hash?: string };
const versions = [...upgrades.slice(0, 1).map((u) => u.replaces), ...upgrades.map((u) => u.wasm_hash)];
/** By the code it names, where it ran on another register. Otherwise by what the public register ran at that time. */
const versionOf = (r: Run) => {
  if (!r.wasm_hash) return 1 + upgrades.filter((u) => u.executed_at && r.generated_at >= u.executed_at).length;
  if (!versions.includes(r.wasm_hash)) throw new Error(`No version of the register has the code ${r.wasm_hash}.`);
  return 1 + versions.indexOf(r.wasm_hash);
};
/** The network a result came from, and on testnet the version of the register. */
const ranOn = (r: Run) => (r.network !== 'testnet' ? 'a local network' : `testnet, version ${versionOf(r)}`);
/** Says which version a testnet result was measured on, when a later one runs now. */
const measuredOn = (r: Run) =>
  ranOn(r) === `testnet, version ${1 + upgrades.filter((u) => u.executed_at).length}`
    ? ''
    : ` (${ranOn(r).replace('testnet, ', '')} of the contract)`;
/** How the running code came about, and what is waiting to replace it. */
const history = () =>
  upgrades
    .map((u, i) =>
      u.execute_tx
        ? `Version ${i + 2} replaced \`${u.replaces.slice(0, 8)}…\` through the contract's own governance: two of three keys proposed it (${tx(u.propose_tx)}; on testnet this project holds all three), and it was carried out after two days in public (${tx(u.execute_tx)}).\n\n`
        : `The source code here is version ${i + 2}, \`${u.wasm_hash}\`. Two of three keys proposed it (${tx(u.propose_tx)}). The contract makes every change wait two days in public, so version ${i + 1} runs until ${minute(u.ready_at)}.\n\n`,
    )
    .join('');

/** A change that the governance announced, and whether it has run. */
const waits = (c: { ready_at: string; propose_tx: string; execute_tx?: string }, done: string, waiting: string) =>
  c.execute_tx
    ? `${done} (${tx(c.execute_tx)}), after two days in public.`
    : `${waiting} It is proposed (${tx(c.propose_tx)}), waits two days in public like every change, and can run from ${minute(c.ready_at)}.`;
const latest = upgrades.at(-1)!;
const mb = (x: number) => `${(x / 1e6).toFixed(1)} MB`;
const callTable = (...contracts: string[]) =>
  table(
    ['Call', 'Instructions', 'Share of the limit', 'Memory', 'Entries read and written'],
    calls.calls
      .filter((c: { call: string }) => contracts.some((name) => c.call.startsWith(`${name}.`)))
      .map(
        (c: {
          call: string;
          instructions: number;
          percent_of_limit: number;
          memory_bytes: number;
          entries_read: number;
          entries_written: number;
        }) => {
          const [, name, when] = /^(\S+(?: to a note)?)(?: \((.+)\))?$/.exec(c.call)!;
          return [
            `\`${name!.replace(' to a note', '')}\`${c.call.includes(' to a note') ? ' to a note' : ''}${when ? `, ${when}` : ''}`,
            n(c.instructions),
            `${c.percent_of_limit}%`,
            mb(c.memory_bytes),
            `${c.entries_read} and ${c.entries_written}`,
          ];
        },
      ),
  ) +
  `\n\nOne transaction may use ${n(calls.limits.instructions)} instructions, ${mb(calls.limits.memory_bytes)} of memory and ${calls.limits.entries} entries.`;
const priceTable = (g: {
  sources: { name: string; usd: number; age_seconds: number }[];
  price: number | null;
  spread_bps: number;
}) =>
  table(
    ['Source', 'Dollars for a euro', 'Age'],
    g.sources.map((o) => [
      o.name,
      o.usd.toFixed(4),
      o.age_seconds < 3600 ? `${o.age_seconds} seconds` : `${Math.round(o.age_seconds / 3600)} hours`,
    ]),
  );

const KINDS: [string, string][] = [
  ['sold_twice', 'Same invoice sold twice'],
  ['sold_after_part_payment', 'Sold again after a part payment'],
  ['raised_and_resold', 'Resold with a higher amount'],
  ['raised_before_sale', 'Amount raised before the first sale'],
  ['renumbered', 'Copy with a changed number'],
  ['invented', 'Forged, invalid number'],
  ['invented_valid_key', 'Forged, valid number'],
  ['reissued', 'Same sale, second genuine invoice'],
  ['collusion', 'Fake sale, genuine papers'],
];
const SYSTEMS: [string, string][] = [
  ['b1', 'Company lien search'],
  ['b2_number', 'Shared list: seller and number'],
  ['b2_similar', 'Fingerprint: similar invoices'],
  ['pledge_access_key', 'PLEDGE, document number'],
  ['pledge_signed', 'PLEDGE, signed'],
];
function fraudTable(month: string, systems = SYSTEMS) {
  const s = fraud.months[month].systems;
  return table(
    ['', ...systems.map(([, name]) => name)],
    [
      ['**Honest requests stopped**', ...systems.map(([id]) => `**${pct(s[id].false_block_percent)}**`)],
      ['**All fraud caught**', ...systems.map(([id]) => `**${pct(s[id].caught_percent)}**`)],
      ...KINDS.map(([kind, name]) => [name, ...systems.map(([id]) => pct(s[id].by_kind[kind].percent))]),
    ],
  );
}
const feb = fraud.months['202402'];
const signed = feb.systems.pledge_signed;
const warned = feb.systems.pledge_signed_with_warning;

const OPERATIONS: Record<string, string> = {
  register_india: 'Register a government-signed invoice',
  register_brazil: 'Register a Brazilian NF-e',
  ack: 'Buyer confirms a debt',
  ask: 'Offer an invoice',
  pledge: 'Finance an invoice and pay the advance',
  pay_part: 'Pay part of an invoice',
  pay_rest: 'Pay the rest',
  bump: 'Pay 120 days of storage',
};

const blocks: Record<string, () => string> = {
  replay: () =>
    table(
      ['Step', 'The contract answers', 'Transaction'],
      replay.steps.map((s: { step: string; outcome: string; hash: string }) => [
        s.step,
        `\`${s.outcome}\``,
        tx(s.hash),
      ]),
    ),
  contracts: () =>
    table(
      ['Contract', 'Address', 'Code on the ledger'],
      [
        ['Invoice registry', d.registry],
        ['USDC (Circle)', d.tokens.USDC],
        ['EURC (Circle)', d.tokens.EURC],
        ['Exchange rates (Reflector)', d.reflector_fx],
        ['Rupee rate (MOCK)', d.mock_oracle],
        ['Receivable notes, factory', d.notes],
        ['Invoice vault', d.vault],
        ['Local-currency payment', lp.contracts.local_pay],
        ['Agent account (spending limit)', acc.contracts.agent_account],
        ['Post-quantum account (ML-DSA-44)', acc.contracts.pq_account],
        ['Payment passport', d.passport],
        ['Cover pool', d.cover],
        ['Price guard', d.price_guard],
        ['Lending app A, its own list only (EXAMPLE)', d.lenders.alone[0]],
        ['Lending app B, its own list only (EXAMPLE)', d.lenders.alone[1]],
        ['Lending app A, with the register (EXAMPLE)', d.lenders.shared[0]],
        ['Lending app B, with the register (EXAMPLE)', d.lenders.shared[1]],
      ].map(([name, id]) => [name, contract(id), codeOf(id)]),
    ) +
    `\n\n${wasm.same} of ${wasm.total} contracts this project deployed run exactly the Wasm that \`stellar contract build\` ` +
    `makes from commit \`${wasm.commit.slice(0, 7)}\`: the hashes of the code fetched from the ledger and of the local build are the same ` +
    `(\`node scripts/verify-wasm.ts\`, ${minute(wasm.generated_at)}). CI rebuilds all of them and fails if a hash differs.` +
    `\n\nGitHub signs what CI built. ${built.signed} of ${built.total} contracts on testnet run a file with such a signature (\`node scripts/signed-build.ts\`, ${minute(built.generated_at)}). To check one yourself:` +
    `\n\n\`\`\`bash\nstellar contract fetch --network testnet --id ${d.cover} --out-file code.wasm\ngh attestation verify code.wasm --repo ${built.repository}\n\`\`\`` +
    `\n\nRegistry Wasm SHA-256: \`${d.wasm_hash}\`\n\n${history()}` +
    `On the Stellar Registry the contract is [\`${d.stellar_registry.name}\`](https://testnet.rgstry.xyz/contracts/${d.stellar_registry.name}) (${tx(d.stellar_registry.name_tx)}) and its code is ` +
    `[\`${d.stellar_registry.code}\`](https://testnet.rgstry.xyz/wasms/${d.stellar_registry.code}) ${d.stellar_registry.version} (${tx(d.stellar_registry.publish_tx)}).`,
  fraud: () =>
    `${n(feb.requests)} requests: ${n(feb.honest)} honest ones from February 2024 and ${n(fraud.frauds_per_kind)} of each fraud.\n\n${fraudTable('202402')}`,
  fraud_january: () =>
    `${n(fraud.months['202401'].requests)} requests, ${n(fraud.months['202401'].honest)} of them honest.\n\n${fraudTable('202401')}`,
  exact: () =>
    `An exact fingerprint of seller, buyer, number, date and amount caught ${pct(feb.systems.b2_exact.caught_percent)} of the fraud. ` +
    `It stopped ${n(feb.systems.b2_exact.false_blocks)} honest requests.`,
  weak: () =>
    `- With a signed invoice, PLEDGE missed ${n(signed.missed)} of ${n(signed.caught + signed.missed)} frauds. All of them were second genuine invoices for one sale, or sales that never happened, with genuine papers.\n` +
    `- Warning about similar invoices raises the share caught from ${pct(signed.caught_percent)} to ${pct(warned.caught_percent)}, but the warning also appears on ${pct(warned.false_block_percent)} of honest requests. The site shows the warning to financiers. The contract does not act on it.\n` +
    `- Without a government signature, as in Brazil, PLEDGE alone caught ${pct(feb.systems.pledge_access_key.caught_percent)}. The simpler fingerprint of similar invoices caught ${pct(feb.systems.b2_similar.caught_percent)}, and stopped ${pct(feb.systems.b2_similar.false_block_percent)} of honest requests. ` +
    `With the warning, PLEDGE refused or flagged ${pct(feb.systems.pledge_access_key_with_warning.caught_percent)} of the fraud and refused no honest request; it flagged ${pct(feb.systems.pledge_access_key_with_warning.false_block_percent)} of them for a second look. That is the setup to use in Brazil, if financiers act on the warning.\n` +
    `- The company lien search caught more fraud than any other method. It also stopped ${pct(feb.systems.b1.false_block_percent)} of honest requests.`,
  interval: () =>
    `No honest request was stopped in ${n(feb.honest)}. With 95% confidence the true rate is below ${signed.false_block_interval[1]}%.`,
  dataset: () =>
    table(
      ['Month', 'Invoices', 'Companies', 'Used in the test', 'Total value'],
      Object.entries<{ invoices: number; issuers: number; usable_invoices: number; total_brl: number }>(
        dataset.months,
      ).map(([m, v]) => [
        `${m.slice(0, 4)}-${m.slice(4)}`,
        n(v.invoices),
        n(v.issuers),
        n(v.usable_invoices),
        `R$ ${(v.total_brl / 1e9).toFixed(2)} billion`,
      ]),
    ),
  measured: () =>
    table(
      ['What', 'Result', 'Ran on', 'Repeat it'],
      (
        [
          [
            'Check one RSA-2048 signature on testnet',
            `${rs256.networks.testnet.cost.verify.percent_of_limit}% of the instruction limit`,
            '`node eval/bench_rs256.ts testnet`',
          ],
          [
            'Register a signed invoice',
            `${costs.operations.register_india.percent_of_limit}% of the limit, ${costs.operations.register_india.fee_xlm.toFixed(3)} XLM`,
            '`node eval/costs.ts local`',
          ],
          [
            'Finance an invoice',
            `${costs.operations.pledge.percent_of_limit}% of the limit, ${costs.operations.pledge.fee_xlm.toFixed(3)} XLM`,
            '`node eval/costs.ts local`',
          ],
          [
            'From a pasted QR code to a financed invoice, for a linked seller with sponsored fees',
            `p50 ${latency.total.p50} s, p95 ${latency.total.p95} s over ${n(latency.runs)} runs`,
            '`node eval/latency.ts local 20`',
          ],
          [
            'Full cycles on testnet',
            `${n(soak.cycles)} cycles, ${n(soak.transactions)} transactions, ${n(soak.violations)} broken invariants`,
            '`node eval/soak.ts local 100 10`',
          ],
          [
            'Fraud decisions repeated on testnet',
            `${n(sample.same_decision)} of ${n(sample.requests)} the same as in the local run`,
            '`node eval/testnet_sample.ts local 200`, after the fraud test',
          ],
          [
            'Real Brazilian access keys through the contract’s parser',
            `${n(keys.keys_checked)} keys, ${n(keys.mismatches)} wrong answers`,
            '`pnpm test:keys`',
          ],
          [
            'Paid checks by a program (x402)',
            `${x402.confirmed_on_ledger} of ${x402.payments} payments on the ledger, p50 ${x402.seconds.p50} s`,
            '`node eval/x402_check.ts`',
          ],
          [
            'Explorer index against the chain',
            `${n(indexer.operations)} random operations, ${indexer.differences} differences`,
            '`node eval/indexer_check.ts local 500`',
          ],
          [
            'One invoice sold to two copies of a lending app',
            `without the register they paid ${lend.without.paid_usdc.toFixed(3)} USDC, with it ${lend.with.paid_usdc.toFixed(3)} USDC; the refused sale moved ${lend.with.refused_moved_usdc} USDC`,
            '`node eval/two_lenders.ts testnet`',
          ],
          [
            `${race.lenders} lenders send money for one invoice within ${within} seconds`,
            `${race.races} races: ${race.paid} payments accepted, ${race.refused} refused; ${race.problems} balances were wrong`,
            '`node eval/race.ts testnet`',
          ],
          [
            'Notes and the vault on testnet',
            `${nv.steps.length} steps, ${nv.refusals_moved_money} refusals that moved money; one vault share went from ${Number(nv.vault.before.usdc_per_share).toFixed(4)} to ${Number(nv.vault.after_payment.usdc_per_share).toFixed(4)} USDC`,
            '`node eval/notes_vault_check.ts testnet`',
          ],
          [
            'A buyer confirms an invoice with an ML-DSA-44 signature on testnet',
            `${n(pqAck.instructions)} instructions, ${pct((pqAck.instructions / accLocal.tx_instruction_limit_testnet) * 100)} of the limit`,
            '`node eval/accounts_check.ts testnet`',
          ],
          [
            'An agent account with a daily limit pays for a check over x402',
            `HTTP ${acc.x402.status}; ${refusedSteps(acc.steps.slice(acc.steps.findIndex((s: { step: string }) => s.step.startsWith('Deploy agent_account'))))} calls outside its rules refused`,
            '`node eval/accounts_check.ts testnet`',
          ],
          [
            'Register an invoice by a zero-knowledge proof',
            `${hidden.cost.by_proof_percent_of_limit}% of the limit, ${hidden.cost.by_proof.fee_xlm.toFixed(3)} XLM; ${(hidden.browser.one_thread.first.total_ms / 1000).toFixed(1)} s to make the first proof in a browser`,
            '`node eval/private_check.ts testnet`',
          ],
          [
            'Euro price that several oracles agree on',
            `${guard.real.sources.length} sources, ${(guard.real.spread_bps / 100).toFixed(2)}% apart; with a MOCK source at twice the price: ${guard.with_a_lying_feed.price === null ? 'no price' : 'a price'}`,
            '`node eval/price_guard_check.ts testnet`',
          ],
          [
            'The tests notice when a contract is wrong',
            `${n(mutants.noticed)} of ${n(mutants.bugs)} small bugs, put in one at a time`,
            '`node eval/mutants.ts`',
          ],
          [
            'Live pages, Lighthouse',
            `accessibility ${site.lowest.accessibility}, performance ${site.lowest.performance} or better`,
            '`node eval/lighthouse.ts <url>`',
          ],
        ] as string[][]
      ).map(([what, result, repeat], i) => [
        what!,
        result!,
        [
          'testnet, a benchmark contract',
          ranOn(costs),
          ranOn(costs),
          ranOn(latency),
          ranOn(soak),
          ranOn(sample),
          'the contract’s parser, on this machine',
          ranOn(x402),
          'a local network',
          ranOn(lend),
          ranOn(race),
          ranOn(nv),
          ranOn(acc),
          ranOn(acc),
          'testnet, a register of its own',
          'testnet',
          'this machine',
          'the live site',
        ][i]!,
        repeat!,
      ]),
    ),
  costs: () =>
    table(
      ['Operation', 'Instructions', 'Share of the limit', 'Fee', 'Transaction'],
      Object.entries<{ instructions: number; percent_of_limit: number; fee_xlm: number; tx: string }>(
        costs.operations,
      ).map(([k, v]) => [
        OPERATIONS[k] ?? k,
        n(v.instructions),
        `${v.percent_of_limit}%`,
        `${v.fee_xlm.toFixed(4)} XLM`,
        tx(v.tx),
      ]),
    ),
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
  soak: () =>
    `${n(soak.cycles)} full cycles by ${soak.accounts} accounts in ${soak.minutes} minutes: ${n(soak.transactions)} transactions and ${n(soak.refused_total)} calls that the contract had to refuse. ` +
    `The record was compared with the expected one ${n(soak.record_checks)} times. Broken invariants: ${soak.violations}. Cycles cut short by network errors: ${soak.incomplete}.`,
  sample: () =>
    `${n(sample.requests)} requests from ${n(sample.sellers)} companies were sent to testnet: ${n(sample.financed)} were financed and ${n(sample.refused)} refused. ` +
    `${n(sample.same_decision)} decisions matched the local run and ${n(sample.different)} differed. Requests lost to network errors: ${sample.incomplete} groups.`,
  glance: () => {
    const caught = (kind: string) => `**${pct(signed.by_kind[kind].percent)}** of ${n(fraud.frauds_per_kind)}`;
    return (
      table(
        ['Signed invoices, sent to the compiled contract', 'Refused'],
        [
          ['The same invoice sold a second time', caught('sold_twice')],
          ['The amount raised before the first sale', caught('raised_before_sale')],
          ['A forged invoice with a valid number: the government never signed it', caught('invented_valid_key')],
          ['A sale that never happened, with genuine papers: PLEDGE cannot see it', caught('collusion')],
          ['**Honest requests**', `**${n(signed.false_blocks)}** of ${n(feb.honest)}`],
        ],
      ) +
      `\n\nThe test had ${KINDS.length} kinds of fraud, ${n(fraud.frauds_per_kind)} of each. PLEDGE stopped every case of ${KINDS.filter(([k]) => signed.by_kind[k].percent === 100).length} kinds and none of the other ${KINDS.filter(([k]) => signed.by_kind[k].percent === 0).length}: ` +
      'a sale that never happened, and a second genuine invoice for one sale.'
    );
  },
  private_route: () =>
    latest.execute_tx
      ? '- **It can hide the customer.** A zero-knowledge proof made in the browser takes the place of the invoice. The buyer and the invoice number stay off the ledger, and a second sale is still refused: https://pledge.prashantthakur.dev/hide.'
      : `Waiting for its two days in public, until ${minute(latest.ready_at)}: a zero-knowledge proof made in the browser that hides the buyer and still blocks a second sale. https://pledge.prashantthakur.dev/hide.`,
  version: () =>
    waits(
      latest,
      `Testnet runs version ${1 + upgrades.length}`,
      `Testnet runs version ${upgrades.length}. The source code here is version ${1 + upgrades.length}.`,
    ),
  claims: () =>
    table(
      ['Claim', 'Measured', 'Repeat it'],
      [
        [
          'An invoice never gets a second financier',
          `${n(soak.cycles)} full cycles on testnet${measuredOn(soak)} and ${n(checks.random_sequences)} random sequences of calls: ${n(soak.violations + checks.random_sequence_violations)} broken rules`,
          '`node eval/soak.ts local 100 10`',
        ],
        [
          `${race.lenders} lenders pay for one invoice within ${within} seconds`,
          `${race.races} races: ${race.paid} payments accepted, ${race.refused} refused, and no refused lender lost its money${measuredOn(race)}`,
          '`node eval/race.ts local`',
        ],
        [
          'Honest sellers are not refused',
          `${n(signed.false_blocks)} of ${n(feb.honest)} honest requests stopped`,
          '`eval/fraud/run.sh`',
        ],
        [
          'Testnet decides like the test',
          `${n(sample.same_decision)} of ${n(sample.requests)} decisions the same${measuredOn(sample)}`,
          '`node eval/testnet_sample.ts local 200`',
        ],
        [
          "A refusal has the contract's own reason",
          `${refusals.refusals.length} of ${refusals.refusals.length + refusals.not_kept} saved from the network, which keeps it for about a week`,
          '`pnpm verify`',
        ],
        [
          'The signature check alone fits in one transaction',
          `${rs256.networks.testnet.cost.verify.percent_of_limit}% of its instruction limit`,
          '`node eval/bench_rs256.ts testnet`',
        ],
        [
          'So does a zero-knowledge proof',
          `${hidden.cost.by_proof_percent_of_limit}% of the limit`,
          '`node eval/private_check.ts testnet`',
        ],
        [
          'The contracts on testnet are the code here',
          `${wasm.same} of ${wasm.total}${wasm.contracts.some((c: { proposed?: boolean }) => c.proposed) ? ', and the register once its waiting upgrade has run' : ''}`,
          '`node scripts/verify-wasm.ts`',
        ],
        [
          'GitHub built that code from this repository',
          `${built.signed} of ${built.total} run a file that GitHub signed`,
          '`node scripts/signed-build.ts`',
        ],
      ],
    ),
  main_contracts: () =>
    table(
      ['Contract', 'Address'],
      [
        ['Invoice register', d.registry],
        ['Invoice vault', d.vault],
        ['Notes, factory', d.notes],
        ['Payment passport', d.passport],
        ['Cover pool', d.cover],
      ].map(([name, id]) => [name, contract(id)]),
    ),
  market_calls: () => callTable('notes', 'note', 'register', 'vault'),
  cover_calls: () => callTable('passport', 'cover'),
  vault_contracts: () =>
    table(
      ['Contract', 'Address', 'Size'],
      [
        [
          'Notes, factory',
          contract(d.notes),
          `${n(calls.wasm_bytes.pledge_notes)} bytes; each note is ${n(calls.wasm_bytes.pledge_note)}`,
        ],
        ['Vault', contract(d.vault), `${n(calls.wasm_bytes.pledge_vault)} bytes`],
      ],
    ),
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
  price_guard: () =>
    priceTable(guard.real) +
    `\n\nRead on testnet on ${minute(guard.generated_at)}. The sources were ${(guard.real.spread_bps / 100).toFixed(2)}% apart, and the guard answered ${guard.real.price}. ` +
    `A second guard had one more source, a MOCK set by hand to twice the price: it gave ${guard.with_a_lying_feed.price === null ? 'no price' : guard.with_a_lying_feed.price}. ` +
    `Reading the guard took ${n(guard.real.instructions)} instructions. The guard is ${contract(guard.contract)}.\n\n` +
    waits(
      d.feed_change,
      'The register on testnet reads the guard for euros',
      'The register on testnet still reads one oracle for euros, and will read the guard.',
    ),
  checks: () =>
    `${checks.contract_tests} contract tests, ${checks.package_tests} tests of the packages and services, and ${checks.browser_tests} browser tests. ` +
    `${checks.contract_line_coverage_percent}% of the contract’s lines are covered. ${n(checks.random_sequences)} random operation sequences broke no invariant. ` +
    `The fuzzer found no crash in ${n(checks.fuzz_runs.operations)} runs of contract operations, ${n(checks.fuzz_runs.evidence)} of whole documents and ${n(checks.fuzz_runs.parsers)} of the parsers alone. ` +
    `We also broke the contracts on purpose, ${n(mutants.bugs)} times, one small bug at a time. The tests noticed ${mutants.noticed === mutants.bugs ? 'every bug' : `${n(mutants.noticed)} of them`}.`,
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
  size_line: () =>
    `- **Little room for new rules.** Version 3 of the register takes ${n(hidden.register.wasm_bytes)} of the ${n(hidden.register.wasm_limit)} bytes that the network allows for one contract.\n` +
    '  A larger change must move something into a contract of its own, as the price guard and the cover pool are.',
  bugs_line: () =>
    `We put ${n(mutants.bugs)} small bugs into the contracts, one at a time, and the tests noticed ${mutants.noticed === mutants.bugs ? 'every one' : n(mutants.noticed)}. Another ${n(mutants.same)} changes made no difference to what the code does.`,
  with_without: () => {
    const [a, b] = ['without', 'with'].map((part) => lend.steps.filter((s: { part: string }) => s.part === part)) as {
      outcome: string;
      hash: string;
    }[][];
    const linked = (what: string, s: { hash: string }) => `[${what}](${explorer('tx', s.hash)})`;
    const paid = (s: { hash: string }) => linked(`paid ${lend.with.paid_usdc.toFixed(3)} USDC`, s);
    return table(
      ['Two copies of one lending app', 'App A', 'App B', 'Paid for one invoice'],
      [
        [
          'Checks the signature, keeps its own list',
          paid(a![0]!),
          paid(a![1]!),
          `**${lend.without.paid_usdc.toFixed(3)} USDC**`,
        ],
        [
          'Also takes the invoice in the register',
          paid(b![0]!),
          linked(`refused, \`${b![1]!.outcome}\``, b![1]!),
          `**${lend.with.paid_usdc.toFixed(3)} USDC**`,
        ],
      ],
    );
  },
  market_deal: () => {
    const { usd_million, deals } = giftCity.total;
    const deal = Math.round((usd_million * 1_000) / deals) * 1_000;
    return `The ${deals} deals on the platforms of GIFT City that quarter were worth about ${deal.toLocaleString('en-US')} US dollars each. One invoice sold twice costs a lender about that much.`;
  },
  gift_city: () =>
    table(
      ['Where the lender is from', 'Active lenders', 'Deals', 'Financed, million US dollars'],
      [
        ...giftCity.lenders.map((l: { from: string; active: number; deals: number; usd_million: number }) => [
          l.from,
          l.active,
          l.deals,
          l.usd_million.toFixed(2),
        ]),
        [
          '**Together**',
          `**${giftCity.total.active}**`,
          `**${giftCity.total.deals}**`,
          `**${giftCity.total.usd_million}**`,
        ],
      ],
    ),
  ask: () =>
    `\`\`\`bash\nnpx https://pledge.prashantthakur.dev/pledge-sdk.tgz key:${lend.invoices.with} --allow-test\n\`\`\``,
  guide_rust: () => `\`\`\`rust\n${readFileSync(`${root}examples/financier.rs`, 'utf8').trim()}\n\`\`\``,
  guide_js: () => `\`\`\`js\n${readFileSync(`${root}examples/ask.mjs`, 'utf8').trim()}\n\`\`\``,
  lenders: () =>
    table(
      ['Step', 'Result', 'Transaction'],
      lend.steps.map((s: { step: string; outcome: string; hash: string }) => [s.step, `\`${s.outcome}\``, tx(s.hash)]),
    ),
  swap_contracts: () =>
    table(
      ['Contract', 'Address'],
      [
        ['Soroswap router', contract(nm.soroswap.router)],
        ['Soroswap factory', contract(nm.soroswap.factory)],
        ['Note of the traded invoice', contract(nm.contracts.note)],
        ['Note/USDC pair', contract(nm.contracts.pair)],
        ['Local-currency payment (local-pay)', contract(lp.contracts.local_pay)],
        [`${lp.local_token.code} (MOCK rupee token)`, contract(lp.contracts.local_token)],
        [`${lp.local_token.code}/USDC pair`, contract(lp.contracts.pair)],
      ],
    ),
  note_market: () =>
    swapSteps(nm.steps) +
    `\n\nThe second wallet paid ${nm.trade.usdc_paid} USDC for ${nm.trade.notes_bought} notes: ` +
    `${nm.trade.price_usdc_per_note} USDC a note, ${nm.trade.discount_to_face_pct}% below face. With ${nm.invoice.days_to_due_at_trade} days to the due date, ` +
    `that price stands for a simple annual yield of ${nm.trade.implied_simple_annual_yield_pct}%. The pool's own price before the trade was ` +
    `${nm.trade.pool_price_before} (${nm.trade.implied_simple_annual_yield_at_pool_price_pct}% a year); the buyer paid ${nm.trade.paid_above_pool_price_pct}% above it, ` +
    `and the trade moved it to ${nm.trade.pool_price_after}. Buying half the pool would have cost ${nm.quote_for_half_the_pool.price_usdc_per_note} USDC a note.`,
  cover: () =>
    table(
      ['Step', 'Result', 'Transaction'],
      cv.steps.map((s: { step: string; outcome: string; hash?: string }) => [
        s.step,
        `\`${s.outcome}\``,
        s.hash ? tx(s.hash) : 'None. Refused in simulation, not sent',
      ]),
    ) +
    `\n\nThe buyer's first invoice, paid by its due date, set the rate for the second at ${cv.cover.rate_bps / 100}% of the cover, ` +
    `against ${cv.cover.new_buyer_rate_bps / 100}% for a buyer with no record. The claim paid ${cv.cover.paid_out_usdc} USDC; ` +
    `the buyer's late payment of ${cv.cover.recovered_usdc} USDC then reached the pool, and the underwriter took out ` +
    `${cv.underwriter.redeemed_usdc} USDC for the ${cv.underwriter.deposit_usdc} put in. Ran on ${ranOn(cv)}.`,
  cover_contracts: () =>
    table(
      ['Contract', 'Address', 'Size'],
      [
        ['Passport', contract(cv.contracts.passport), `${n(calls.wasm_bytes.pledge_passport)} bytes`],
        ['Cover pool', contract(cv.contracts.cover), `${n(calls.wasm_bytes.pledge_cover)} bytes`],
      ],
    ),
  market_cost: () =>
    `On testnet, registering a signed Indian invoice cost ${costs.operations.register_india.fee_xlm.toFixed(3)} XLM in network fees ` +
    `and claiming it for a financier ${costs.operations.pledge.fee_xlm.toFixed(3)} XLM. A paid check costs ${x402.price_usdc} USDC; ` +
    `the agent that bought ${x402.payments} of them spent ${x402.agent_xlm_spent} XLM, because the payment service paid the network fee.`,
  local_pay: () =>
    swapSteps(lp.steps) +
    `\n\nThe invoice was for ${lp.invoice.rupees} rupees, ${lp.invoice.owed_usdc} USDC at the register's rate of ` +
    `${lp.invoice.register_rupees_per_usdc} rupees to the dollar. The payer spent ${lp.payment.spent_local} ${lp.local_token.code}, ` +
    `${lp.payment.effective_local_per_usdc} to the dollar: ${lp.payment.paid_above_pool_rate_pct}% above the pool's starting rate. ` +
    `${lp.payment.returned_to_payer_local} of the ${lp.payment.max_in_signed_local} the payer allowed came back in the same transaction. ` +
    (lp.refusals_moved_money === 0
      ? `Neither refusal moved any money.`
      : `The refusals moved money in ${lp.refusals_moved_money} cases.`),
};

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
  'submission/buidl.md',
];
const check = process.argv.includes('--check');
let outdated = 0;
for (const path of DOCUMENTS) {
  if (!existsSync(root + path)) continue;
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
