// Costs, speed, repeated runs, and the contracts built on the register. Each opens when a reader wants it.
import deployment from '../../../../../deployments/testnet.json';
import labels from '../../../../../eval/labels.json';
import { TxLink as Tx } from '@/components/audit';
import { explorerLink } from '@pledge/sdk';
import { DemoStatus } from '@/components/demo-status';
import { Fold, Run } from '@/components/run';
import { count, trimIds } from '@/lib/format';
import {
  accessKeys,
  accountsTestnet as acc,
  costs,
  cover as cv,
  localPay as lp,
  noteMarket as nm,
  dataset,
  indexer,
  latency,
  passkey,
  priceGuard as guard,
  notesVault as nv,
  rs256,
  sample,
  soak,
  withdrawal,
  x402,
} from '@/lib/results';
import type { Change } from './contracts';
import { Folded, Out, Table, minute } from './parts';

const jan = dataset.months['202401'];
const { cost } = rs256.networks.testnet;
const feed: Change = deployment.feed_change;
const OPERATIONS: Record<string, string> = labels.operations;

const age = (seconds: number) =>
  seconds < 3600 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds / 3600)} h`;

export const Measurements = () => (
  <section id="more" aria-labelledby="more-title" className="wrap pt-20">
    <h2 id="more-title">More measurements</h2>
    <p className="mt-3 mb-6 max-w-[62ch] text-ink-2">
      Costs, speed, repeated runs, and the contracts built on the register. Open the one you want to see.
    </p>
    <Folded id="load" title="The same answers on testnet" command="node eval/soak.ts local 100 10">
      <p className="mt-4 max-w-[64ch] text-lg">
        {count(sample.requests)} of those requests were repeated on testnet. {count(sample.same_decision)} got the same
        decision as in the local run. Separately, {soak.accounts} accounts went through {count(soak.cycles)} full cycles
        in {count(soak.transactions)} transactions. Broken invariants: {soak.violations}. The first of three such runs
        had one answer that could not be explained, and{' '}
        <Out href="https://github.com/Prashant-thakur77/pledge/blob/main/docs/evaluation.md">
          all three are published
        </Out>
        . The sample and this run used <Out href={explorerLink('contract', soak.registry)}>a second register</Out> with
        the code of version 3, so that a thousand test invoices do not bury what visitors do on the public one.
      </p>
    </Folded>
    <Folded id="real-data" title="Real invoices" command="pnpm test:keys">
      <p className="mt-4 max-w-[64ch] text-lg">
        The contract&rsquo;s parser read {count(accessKeys.keys_checked)} access keys from Brazil&rsquo;s open
        government data for January 2024. {count(accessKeys.damaged_on_purpose)} were damaged on purpose. Wrong answers:{' '}
        {accessKeys.mismatches}. Those invoices come from {count(jan.issuers)} companies. Tax numbers are pseudonymised
        before they enter the repository.
      </p>
    </Folded>
    <Folded
      id="price"
      title="An exchange rate that one feed cannot move"
      command="node eval/price_guard_check.ts testnet"
    >
      <p className="mt-4 max-w-[64ch] text-lg">
        The register caps an advance at the invoice&rsquo;s value in dollars, so a wrong rate would let a seller borrow
        too much. The price guard takes the middle of {guard.real.sources.length} euro prices from two providers, which
        were {(guard.real.spread_bps / 100).toFixed(2)}% apart. With a MOCK feed added that answers double, it refuses
        to give a price at all.
      </p>
      <Table
        label="Euro prices the guard read"
        head={['Feed', 'Dollars for one euro', 'Age']}
        rows={guard.real.sources.map((x) => [x.name, x.usd.toFixed(4), age(x.age_seconds)])}
      />
      <p className="mt-4 max-w-[64ch] text-ink-2">
        {feed.execute_tx ? (
          <>
            The register reads euro prices from the guard. Two of three keys proposed the change in{' '}
            <Tx hash={feed.propose_tx} />, and <Tx hash={feed.execute_tx} /> carried it out after two days in public.
          </>
        ) : (
          <>
            Two of three keys proposed in <Tx hash={feed.propose_tx} /> that the register reads euro prices from the
            guard. Every change waits two days in public, and anyone can put this one live from {minute(feed.ready_at)}.
            Until somebody does, euro prices come from Reflector alone.
          </>
        )}
      </p>
    </Folded>
    <Folded id="time" title="From a signed document to money" command="node eval/latency.ts local 20">
      <Table
        label="Seconds for each step"
        head={['Step', 'Half of the runs within', '95% within']}
        rows={(
          [
            ['register', 'Register the invoice'],
            ['offer', 'Offer it'],
            ['finance', 'Finance it'],
            ['total', 'All three'],
          ] as const
        ).map(([k, name]) => [name, `${latency[k].p50} s`, `${latency[k].p95} s`])}
      />
      <p className="mt-4 text-ink-2">
        {count(latency.runs)} runs on testnet with sponsored fees. Each step waits for its own ledger.
      </p>
    </Folded>
    <Folded id="signature" title="Cost of checking a signature" command="node eval/bench_rs256.ts testnet">
      <p className="mt-4 max-w-[64ch] text-lg">
        One RSA-2048 check takes {count(cost.verify.instructions)} instructions, {cost.verify.percent_of_limit}% of what
        a transaction may use. Reading the invoice as well brings it to {cost.verify_parse.percent_of_limit}%.
      </p>
    </Folded>
    <Folded id="costs" title="Cost of each operation" command="node eval/costs.ts local">
      <Fold title={`${Object.keys(costs.operations).length} operations`}>
        <Table
          label="Cost of each operation"
          head={['Operation', 'Share of the limit', 'Fee', 'Transaction']}
          rows={Object.entries(costs.operations).map(([k, v]) => [
            OPERATIONS[k] ?? k,
            `${v.percent_of_limit}%`,
            `${v.fee_xlm.toFixed(4)} XLM`,
            <Tx key="t" hash={v.tx} />,
          ])}
        />
      </Fold>
      <Fold
        title={`${Object.keys({ ...nv.costs, ...cv.costs }).length} calls to the notes, the vault, the passport and the cover pool`}
        className=""
      >
        <Table
          label="Cost of each call to the contracts built on the register"
          head={['Call', 'Instructions', 'Fee']}
          rows={Object.entries({ ...nv.costs, ...cv.costs }).map(([call, c]) => [
            <span key="c" className="mono">
              {call}
            </span>,
            count(c.instructions),
            `${c.fee_xlm < 1 ? c.fee_xlm.toFixed(4) : c.fee_xlm.toFixed(2)} XLM`,
          ])}
        />
      </Fold>
    </Folded>
    <Folded id="demo" title="Demo money right now">
      <p className="mt-3 max-w-[62ch] text-ink-2">
        Visitors try the site with test USDC from a demo treasury, and the cover pool and the vault lend from their own
        capital. These figures are read from the contracts when you open the page, not from a result file. If one runs
        low, a visitor&rsquo;s step can fail for that reason alone.
      </p>
      <DemoStatus />
    </Folded>
    <Folded
      id="market"
      title="Notes and a vault that call the register"
      command="node eval/notes_vault_check.ts testnet"
    >
      <p className="mt-4 max-w-[64ch] text-lg">
        A factory turns a financed invoice into notes that holders redeem pro rata, and a vault that anyone funds
        finances only invoices that meet its rules. Both take the register&rsquo;s lock in the same transaction.
        Refusals that moved money: {nv.refusals_moved_money}.
      </p>
      <Run name="The recorded run" steps={nv.steps} />
    </Folded>
    <Folded
      id="exchange"
      title="Notes on an exchange, and paying in local money"
      command="node eval/soroswap_check.ts testnet"
    >
      <p className="mt-4 max-w-[64ch] text-lg">
        A note/USDC pool on Soroswap priced a note at {nm.trade.price_usdc_per_note} USDC,{' '}
        {nm.invoice.days_to_due_at_trade} days before the invoice was due. We opened that pool and set its starting
        price. A second contract swaps a buyer&rsquo;s MOCK rupee tokens for exactly what is owed and pays the register
        in one transaction. Refusals that moved money: {lp.refusals_moved_money}.
      </p>
      <Run name="The note trade" steps={nm.steps} />
      <Run name="The local-currency payment" steps={lp.steps} />
    </Folded>
    <Folded id="cover" title="A payment record, and cover priced from it" command="node eval/cover_check.ts testnet">
      <p className="mt-4 max-w-[64ch] text-lg">
        A passport contract counts, for each buyer and seller, the financed invoices paid by their date, seen overdue,
        paid late or disputed. A cover pool prices insurance from that count: {(cv.cover.rate_bps / 100).toFixed(2)}%
        for a buyer who had paid on time, against {(cv.cover.new_buyer_rate_bps / 100).toFixed(2)}% for a new one. When
        the buyer was late, the claim paid the financier and moved the invoice to the pool in one transaction, and the
        late payment then went to the pool.
      </p>
      <Run name="The recorded run" steps={cv.steps} />
    </Folded>
    <Folded id="accounts" title="Two contract accounts" command="node eval/accounts_check.ts testnet">
      <p className="mt-4 max-w-[64ch] text-lg">
        A buyer account checks an ML-DSA-44 signature, added to the network in protocol {acc.protocol_version}, before
        it confirms an invoice. An agent account lets its key pay only listed payees, up to{' '}
        {acc.agent_account_policy.daily_limit_usdc} USDC a day, and it paid for one check over x402.
      </p>
      <Run name="The recorded run" steps={acc.steps.map((s) => ({ ...s, step: trimIds(s.step) }))} />
      <Fold title="What to know about this run" className="">
        <ul className="mt-4 grid max-w-[70ch] gap-3 text-ink-2">
          {acc.caveats.map((c) => (
            <li key={c} className="border-l-2 border-rule pl-4">
              {c}
            </li>
          ))}
        </ul>
      </Fold>
    </Folded>
    <Folded
      id="passkey"
      title="Two visitors with passkeys and no money for fees"
      command="node eval/passkey_check.ts testnet"
    >
      <p className="mt-4 max-w-[64ch] text-lg">
        Neither account ever held XLM. {passkey.relayer} paid every fee. The passkey devices were {passkey.device}.
      </p>
      <Fold title={`The recorded run: ${passkey.steps.length} steps`}>
        <Table
          label="Passkey run"
          head={['Step', 'Seconds', 'Transaction']}
          rows={passkey.steps.map((s) => [s.step, s.seconds.toFixed(1), <Tx key="t" hash={s.hash} />])}
        />
      </Fold>
    </Folded>
    <Folded id="agent" title="An agent that pays for its own checks" command="node eval/x402_check.ts">
      <p className="mt-4 max-w-[64ch] text-lg">
        An underwriting program works through {x402.applications.length} applications. Each register check costs{' '}
        {x402.price_usdc} USDC, paid over x402 without an account. The ledger confirmed {x402.confirmed_on_ledger} of{' '}
        {x402.payments} payments, half of them within {x402.seconds.p50} seconds. It stopped when its budget was used
        up. The decisions follow fixed rules, not a language model.
      </p>
      <Fold title={`${x402.applications.length} decisions, with the reason and the payment`}>
        <Table
          label="Decisions of the underwriting program"
          head={['Application', 'Decision', 'Reason', 'Payment']}
          rows={x402.applications.map((a) => [
            a.name,
            a.accepted ? 'Accept' : 'Decline',
            a.reason,
            a.payment ? <Tx key="t" hash={a.payment} /> : 'None needed',
          ])}
        />
      </Fold>
    </Folded>
    <Folded id="withdrawal" title="From USDC to an anchor" command="node eval/withdraw_check.ts">
      <p className="mt-4 max-w-[64ch] text-lg">
        A passkey account signed in with {withdrawal.sign_in} and withdrew {withdrawal.amount_usdc} USDC with{' '}
        {withdrawal.transfer}. Status: {withdrawal.status}. {withdrawal.label}. <Tx hash={withdrawal.payment} />
      </p>
    </Folded>
    <Folded id="index" title="The explorer matches the chain" command="node eval/indexer_check.ts local 500">
      <p className="mt-4 max-w-[64ch] text-lg">
        After {count(indexer.operations)} random operations on a local network, {count(indexer.invoices_compared)}{' '}
        invoices were compared field by field with the contract. Differences: {indexer.differences}.
      </p>
    </Folded>
  </section>
);
