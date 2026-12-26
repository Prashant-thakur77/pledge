// The two tables that sum everything up, and the examples in the guides.
import { readFileSync } from 'node:fs';
import { root } from '../lib/root.ts';
import {
  accounts,
  accountsLocal,
  built,
  checks,
  costs,
  guard,
  hidden,
  indexer,
  keys,
  latency,
  lenders,
  mutants,
  notesVault,
  race,
  refusals,
  rs256,
  sample,
  site,
  soak,
  wasm,
  x402,
} from './results.ts';
import { type Blocks, measuredOn, n, pct, ranOn, table } from './write.ts';
import { feb, signed } from './fraud.ts';
import { within } from './tests.ts';

const pqAck = accounts.steps.find((s: { outcome: string }) => s.outcome === 'ACKNOWLEDGED');
const refusedSteps = (steps: { outcome: string }[]) => steps.filter((s) => s.outcome.startsWith('REFUSED')).length;

export const overviewBlocks: Blocks = {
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
  measured: () =>
    table(
      ['What', 'Result', 'Ran on', 'Repeat it'],
      [
        [
          'Check one RSA-2048 signature on testnet',
          `${rs256.networks.testnet.cost.verify.percent_of_limit}% of the instruction limit`,
          'testnet, a benchmark contract',
          '`node eval/bench_rs256.ts testnet`',
        ],
        [
          'Register a signed invoice',
          `${costs.operations.register_india.percent_of_limit}% of the limit, ${costs.operations.register_india.fee_xlm.toFixed(3)} XLM`,
          ranOn(costs),
          '`node eval/costs.ts local`',
        ],
        [
          'Finance an invoice',
          `${costs.operations.pledge.percent_of_limit}% of the limit, ${costs.operations.pledge.fee_xlm.toFixed(3)} XLM`,
          ranOn(costs),
          '`node eval/costs.ts local`',
        ],
        [
          'From a pasted QR code to a financed invoice, for a linked seller with sponsored fees',
          `p50 ${latency.total.p50} s, p95 ${latency.total.p95} s over ${n(latency.runs)} runs`,
          ranOn(latency),
          '`node eval/latency.ts local 20`',
        ],
        [
          'Full cycles on testnet',
          `${n(soak.cycles)} cycles, ${n(soak.transactions)} transactions, ${n(soak.violations)} broken invariants`,
          ranOn(soak),
          '`node eval/soak.ts local 100 10`',
        ],
        [
          'Fraud decisions repeated on testnet',
          `${n(sample.same_decision)} of ${n(sample.requests)} the same as in the local run`,
          ranOn(sample),
          '`node eval/testnet_sample.ts local 200`, after the fraud test',
        ],
        [
          'Real Brazilian access keys through the contract’s parser',
          `${n(keys.keys_checked)} keys, ${n(keys.mismatches)} wrong answers`,
          'the contract’s parser, on this machine',
          '`pnpm test:keys`',
        ],
        [
          'Paid checks by a program (x402)',
          `${x402.confirmed_on_ledger} of ${x402.payments} payments on the ledger, p50 ${x402.seconds.p50} s`,
          ranOn(x402),
          '`node eval/x402_check.ts`',
        ],
        [
          'Explorer index against the chain',
          `${n(indexer.operations)} random operations, ${indexer.differences} differences`,
          'a local network',
          '`node eval/indexer_check.ts local 500`',
        ],
        [
          'One invoice sold to two copies of a lending app',
          `without the register they paid ${lenders.without.paid_usdc.toFixed(3)} USDC, with it ${lenders.with.paid_usdc.toFixed(3)} USDC; the refused sale moved ${lenders.with.refused_moved_usdc} USDC`,
          ranOn(lenders),
          '`node eval/two_lenders.ts testnet`',
        ],
        [
          `${race.lenders} lenders send money for one invoice within ${within} seconds`,
          `${race.races} races: ${race.paid} payments accepted, ${race.refused} refused; ${race.problems} balances were wrong`,
          ranOn(race),
          '`node eval/race.ts testnet`',
        ],
        [
          'Notes and the vault on testnet',
          `${notesVault.steps.length} steps, ${notesVault.refusals_moved_money} refusals that moved money; one vault share went from ${Number(notesVault.vault.before.usdc_per_share).toFixed(4)} to ${Number(notesVault.vault.after_payment.usdc_per_share).toFixed(4)} USDC`,
          ranOn(notesVault),
          '`node eval/notes_vault_check.ts testnet`',
        ],
        [
          'A buyer confirms an invoice with an ML-DSA-44 signature on testnet',
          `${n(pqAck.instructions)} instructions, ${pct((pqAck.instructions / accountsLocal.tx_instruction_limit_testnet) * 100)} of the limit`,
          ranOn(accounts),
          '`node eval/accounts_check.ts testnet`',
        ],
        [
          'An agent account with a daily limit pays for a check over x402',
          `HTTP ${accounts.x402.status}; ${refusedSteps(accounts.steps.slice(accounts.steps.findIndex((s: { step: string }) => s.step.startsWith('Deploy agent_account'))))} calls outside its rules refused`,
          ranOn(accounts),
          '`node eval/accounts_check.ts testnet`',
        ],
        [
          'Register an invoice by a zero-knowledge proof',
          `${hidden.cost.by_proof_percent_of_limit}% of the limit, ${hidden.cost.by_proof.fee_xlm.toFixed(3)} XLM; ${(hidden.browser.one_thread.first.total_ms / 1000).toFixed(1)} s to make the first proof in a browser`,
          'testnet, a register of its own',
          '`node eval/private_check.ts testnet`',
        ],
        [
          'Euro price that several oracles agree on',
          `${guard.real.sources.length} sources, ${(guard.real.spread_bps / 100).toFixed(2)}% apart; with a MOCK source at twice the price: ${guard.with_a_lying_feed.price === null ? 'no price' : 'a price'}`,
          'testnet',
          '`node eval/price_guard_check.ts testnet`',
        ],
        [
          'The tests notice when a contract is wrong',
          `${n(mutants.noticed)} of ${n(mutants.bugs)} small bugs, put in one at a time`,
          'this machine',
          '`node eval/mutants.ts`',
        ],
        [
          'Live pages, Lighthouse',
          `accessibility ${site.lowest.accessibility}, performance ${site.lowest.performance} or better`,
          'the live site',
          '`node eval/lighthouse.ts <url>`',
        ],
      ],
    ),
  ask: () =>
    `\`\`\`bash\nnpx https://pledge.prashantthakur.dev/pledge-sdk.tgz key:${lenders.invoices.with} --allow-test\n\`\`\``,
  guide_rust: () => `\`\`\`rust\n${readFileSync(`${root}examples/financier.rs`, 'utf8').trim()}\n\`\`\``,
  guide_js: () => `\`\`\`js\n${readFileSync(`${root}examples/ask.mjs`, 'utf8').trim()}\n\`\`\``,
};
