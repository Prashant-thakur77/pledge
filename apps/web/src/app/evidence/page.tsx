import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import deployment from '../../../../../deployments/testnet.json';
import labels from '../../../../../eval/labels.json';
import { Audit, TxLink as Tx } from '@/components/audit';
import { explorerLink } from '@pledge/sdk';
import { DemoStatus } from '@/components/demo-status';
import { Fold, Run } from '@/components/run';
import { PageHead } from '@/components/ui';
import { count, day, trimIds } from '@/lib/format';
import { KINDS, SYSTEMS, SYSTEM_NAMES, percent } from '@/lib/story';
import {
  accessKeys,
  accountsTestnet as acc,
  costs,
  cover as cv,
  localPay as lp,
  noteMarket as nm,
  dataset,
  fraud,
  indexer,
  latency,
  passkey,
  priceGuard as guard,
  race,
  replay,
  notesVault as nv,
  rs256,
  sample,
  signedBuild,
  soak,
  twoLenders,
  wasmMatch,
  withdrawal,
  x402,
} from '@/lib/results';

interface Change {
  wasm_hash?: string;
  propose_tx: string;
  ready_at: string;
  execute_tx?: string;
}
const upgrades: Change[] = deployment.upgrades;
const feed: Change = deployment.feed_change;
interface Seed {
  usdc: string;
  txs: string[];
}
/** Missing until a new vault or pool has been given money. */
const { vault_seed: vaultSeed, cover_seed: coverSeed } = deployment as { vault_seed?: Seed; cover_seed?: Seed };

export const metadata: Metadata = {
  title: 'Evidence',
  description: 'Contracts, transactions, measurements and everything that is simulated.',
};

const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a className="link wrap-anywhere" href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
);

function Table({ label, head, rows }: { label: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <>
      {head.length > 3 && (
        <p className="mt-6 -mb-3 text-[0.9rem] text-ink-2 sm:hidden" aria-hidden="true">
          Swipe the table sideways for the rest &rarr;
        </p>
      )}
      <div className="sheet scrolls mt-6 overflow-x-auto" tabIndex={0} role="region" aria-label={label}>
        <table className={`w-full text-left ${head.length > 3 ? 'min-w-xl' : 'min-w-md'}`}>
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h} scope="col" className="head border-b border-rule px-3 py-3 md:px-5">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="rows">
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className={`px-3 py-3 align-top md:px-5 ${j > 0 ? 'figure' : ''}`}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
const age = (seconds: number) =>
  seconds < 3600 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds / 3600)} h`;
const Repeat = ({ command }: { command: string }) => (
  <p className="mt-4 text-ink-2">
    Repeat it: <code className="mono text-ink">{command}</code>
    {command.includes(' local') && ', while pnpm demo runs'}
  </p>
);
const Section = ({
  id,
  title,
  command,
  children,
}: {
  id: string;
  title: string;
  command?: string;
  children: ReactNode;
}) => (
  <section id={id} aria-labelledby={`${id}-title`} className="wrap pt-20">
    <h2 id={`${id}-title`}>{title}</h2>
    {children}
    {command && <Repeat command={command} />}
  </section>
);

/** A section that shows only its title until somebody opens it, or follows a link to it. */
const Folded = ({
  id,
  title,
  command,
  children,
}: {
  id: string;
  title: string;
  command?: string;
  children: ReactNode;
}) => (
  <details id={id} className="fold scroll-mt-28">
    <summary>
      <h3>{title}</h3>
    </summary>
    {children}
    {command && <Repeat command={command} />}
  </details>
);

const OTHERS: [string, string | null][] = [
  ['EURC (Circle)', deployment.tokens.EURC],
  ['Exchange rates (Reflector)', deployment.reflector_fx],
  ['Rupee rate (MOCK)', deployment.mock_oracle],
  ['Price guard', deployment.price_guard],
  ['Receivable notes, factory', deployment.notes],
  ['Invoice vault', deployment.vault],
  ['Payment passport', deployment.passport],
  ['Cover pool', deployment.cover],
  ['Local-currency payment', lp.contracts.local_pay],
  ['Rupee token (MOCK)', lp.contracts.local_token],
  ['Exchange router (Soroswap)', nm.soroswap.router],
  ['Agent account', acc.contracts.agent_account],
  ['Post-quantum account', acc.contracts.pq_account],
];
const Addresses = ({ rows }: { rows: [string, string | null][] }) => (
  <dl className="sheet rows mt-4">
    {rows.map(([name, id]) => (
      <div key={name} className="grid gap-x-8 px-5 py-3 md:grid-cols-[16rem_1fr]">
        <dt>{name}</dt>
        <dd>
          <Out href={explorerLink('contract', id!)}>
            <span className="mono">{id}</span>
          </Out>
        </dd>
      </div>
    ))}
  </dl>
);

const In = ({ to, children }: { to: string; children: ReactNode }) => (
  <a className="link" href={to}>
    {children}
  </a>
);
const ours = { all: wasmMatch.contracts.length, same: wasmMatch.contracts.filter((c) => c.same).length };
/** The claims a reader would doubt first, and the quickest way to test each one. */
const CHECKS: [string, ReactNode][] = [
  [
    'A financed invoice cannot be sold twice',
    <>
      Play every part yourself on <In to="/try">one page</In>, or open the refused transaction in{' '}
      <In to="#replay">the recorded run</In>.
    </>,
  ],
  [
    'The contract checks the government’s signature itself',
    <>
      Change one character of an e-invoice that India&rsquo;s tax portal signed with its real key, or check one of your
      own, on <In to="/#tamper">the home page</In>. The contract on testnet answers.
    </>,
  ],
  [
    'It reads real invoices, not only ours',
    <>
      <In to="#real-data">Access keys from open government data</In>, read by the contract’s own parser.
    </>,
  ],
  [
    'Most double sales are caught, and some are not',
    <>
      The <In to="#fraud">fraud table</In> has the misses in the same rows as the catches.
    </>,
  ],
  [
    'Other contracts can rely on the lock',
    <>
      Two <In to="#lenders">lending apps</In>, <In to="#market">notes, a vault</In> and{' '}
      <In to="#cover">a cover pool</In> take it before they pay.
    </>,
  ],
  [
    `${ours.same} of our ${ours.all} contracts run exactly the code in this repository`,
    <>
      <In to="#contracts">Addresses, hashes</In> and the command that rebuilds and compares them.
      {ours.same < ours.all &&
        ` The other is the register: its next version is public and can run from ${day(Date.parse(deployment.upgrades!.at(-1)!.ready_at) / 1000)}.`}
    </>,
  ],
];

const minute = (iso: string) => `${day(Date.parse(iso) / 1000)}, ${iso.slice(11, 16)} UTC`;
const OPERATIONS: Record<string, string> = labels.operations;

const INDEX = [
  ['replay', 'One invoice, three offers'],
  ['lenders', 'Two lending apps'],
  ['race', 'All at once'],
  ['fraud', 'Fraud caught'],
  ['contracts', 'Contracts'],
  ['mock', 'What is simulated'],
  ['limits', 'Limits'],
  ['more', 'More measurements'],
] as const;

export default function Evidence() {
  const february = fraud.months['202402'];
  const { systems } = february;
  const jan = dataset.months['202401'];
  const { cost } = rs256.networks.testnet;
  return (
    <>
      <PageHead title="Check it yourself">
        <p>Every measurement here comes from a result file in the repository, written by the script named beside it.</p>
      </PageHead>
      <Audit registry={deployment.registry} wasmHash={deployment.wasm_hash} next={deployment.upgrades.at(-1)} />
      <section aria-labelledby="checks-title" className="wrap pt-12">
        <h2 id="checks-title">What to check, and where</h2>
        <dl className="sheet rows mt-6">
          {CHECKS.map(([claim, where]) => (
            <div key={claim} className="grid gap-x-8 gap-y-1 px-5 py-4 md:grid-cols-[22rem_1fr]">
              <dt className="font-medium">{claim}</dt>
              <dd className="max-w-[60ch]">{where}</dd>
            </div>
          ))}
        </dl>
      </section>
      <nav aria-label="On this page" className="wrap pt-12">
        <p className="tag">On this page</p>
        <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-[0.95rem]">
          {INDEX.map(([id, name]) => (
            <li key={id}>
              <a className="link" href={`#${id}`}>
                {name}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <Section id="replay" title="One invoice, offered three times" command="pnpm replay">
        <Run name="Recorded run" steps={replay.steps} open />
      </Section>

      <Section
        id="lenders"
        title="Two lending apps, with and without the register"
        command="node eval/two_lenders.ts testnet"
      >
        <p className="mt-4 max-w-[64ch] text-lg">
          Four example lending apps, written for this project, run the same code. All four read from the register that a
          signature is genuine. Two then go by their own list, and together they paid{' '}
          {twoLenders.without.paid_usdc.toFixed(3)} USDC for one invoice. The other two also take each invoice in the
          register. They paid {twoLenders.with.paid_usdc.toFixed(3)} USDC, and the refused sale moved{' '}
          {twoLenders.with.refused_moved_usdc} USDC.{' '}
          <Link className="link" href="/twice">
            Do it yourself
          </Link>
          .
        </p>
        <Run name="The recorded run" steps={twoLenders.steps} />
      </Section>

      <Section
        id="race"
        title={`${race.lenders} payments for one invoice, within seconds`}
        command="node eval/race.ts local"
      >
        <p className="mt-4 max-w-[64ch] text-lg">
          Each of {race.lenders} accounts asked the register first, and each was told that the invoice was free. Then
          all of them paid. In {race.races} races {race.paid} payments were accepted and {race.refused} refused. The
          balances before and after showed that no refused lender had lost its money.
        </p>
        <Table
          label="Races on testnet"
          head={['Race', 'Sent within', 'Ledgers', 'Accepted', 'Refused', 'The payment that won']}
          rows={race.runs.map((r, i) => [
            i + 1,
            `${(r.sent_within_ms / 1000).toFixed(1)} s`,
            r.ledgers.map(count).join(' and '),
            r.paid,
            r.refused,
            <Tx key="t" hash={r.entries.find((e) => e.outcome === 'PLEDGED')!.hash} />,
          ])}
        />
        <p className="mt-4">
          <Link className="link" href="/twice#race">
            Every payment of one race, in the order in which the ledger took them
          </Link>
        </p>
      </Section>

      <Section id="fraud" title="Fraud caught, and honest sellers stopped" command="eval/fraud/run.sh">
        <p className="mt-4 max-w-[64ch] text-lg">
          {count(february.honest)} real invoices from Brazil&rsquo;s open government data, February 2024, with{' '}
          {count(fraud.frauds_per_kind)} frauds of each kind added. The compiled contract answered every request. The
          last three columns are models of the checks lenders can use today. The signed documents carry a TEST key.
        </p>
        <Table
          label="Share of requests stopped"
          head={['Stopped', ...SYSTEMS.map((s) => SYSTEM_NAMES[s])]}
          rows={[
            ...KINDS.map(([kind, name]) => [name, ...SYSTEMS.map((s) => percent(systems[s].by_kind[kind].percent))]),
            [
              <strong key="h">Honest requests stopped by mistake</strong>,
              ...SYSTEMS.map((s) => <strong key={s}>{percent(systems[s].false_block_percent)}</strong>),
            ],
            [
              <strong key="c">All fraud caught</strong>,
              ...SYSTEMS.map((s) => <strong key={s}>{percent(systems[s].caught_percent)}</strong>),
            ],
          ]}
        />
        <p className="mt-4 max-w-[64ch] text-ink-2">
          Nothing here catches a second genuine invoice for one sale without also stopping honest sellers.{' '}
          <Out href="https://github.com/Prashant-thakur77/pledge/blob/main/docs/evaluation.md">Method and caveats</Out>
        </p>
      </Section>

      <Section id="contracts" title="Contracts on testnet">
        <p className="mt-4 max-w-[64ch] text-lg">
          {ours.same} of the {ours.all} contracts we put on testnet run exactly the code this repository builds.{' '}
          {ours.same < ours.all &&
            'The other is the register. Its next version is built here, and the last paragraph of this part says when it can run. '}
          <code className="mono text-[0.9em]">node scripts/verify-wasm.ts</code> compares them. The tokens, the
          Reflector rates and the Soroswap router belong to others.
        </p>
        <p className="mt-4 max-w-[64ch] text-lg">
          GitHub built the code of {signedBuild.signed} of them from the public repository and{' '}
          <a className="link" href={`https://github.com/${signedBuild.repository}/attestations`}>
            signed the files
          </a>
          . <code className="mono text-[0.9em]">gh attestation verify</code> checks such a file, and{' '}
          <code className="mono text-[0.9em]">node scripts/signed-build.ts</code> fetches each one from the ledger and
          checks it.
        </p>
        <Addresses
          rows={[
            ['Invoice registry', deployment.registry],
            ['USDC (Circle)', deployment.tokens.USDC],
          ]}
        />
        <Fold title={`${OTHERS.length} more contracts`} className="mt-4">
          <Addresses rows={OTHERS} />
        </Fold>
        {vaultSeed && (
          <p className="mt-4 max-w-[64ch] text-ink-2">
            The project put {vaultSeed.usdc} test USDC into the vault so that visitors&rsquo; invoices fit its rules,
            last in <Tx hash={vaultSeed.txs.at(-1)!} />. The depositors&rsquo; keys were not kept.
          </p>
        )}
        {coverSeed && (
          <p className="mt-4 max-w-[64ch] text-ink-2">
            It put {coverSeed.usdc} test USDC into the cover pool so that visitors can insure invoices, last in{' '}
            <Tx hash={coverSeed.txs.at(-1)!} />. Those keys were not kept either.
          </p>
        )}
        <p className="mt-4 text-ink-2">
          Registry Wasm SHA-256: <span className="mono break-all text-ink">{deployment.wasm_hash}</span>
        </p>
        {upgrades.map((u, i) => (
          <p key={u.propose_tx} className="mt-4 max-w-[64ch] text-ink-2">
            {u.execute_tx ? (
              <>
                Version {i + 2} was proposed by two of three keys in <Tx hash={u.propose_tx} />, and{' '}
                <Tx hash={u.execute_tx} /> carried it out after two days in public. The address and the invoices stayed
                the same.
              </>
            ) : (
              <>
                Version {i + 2} was proposed by two of three keys in <Tx hash={u.propose_tx} />. The contract makes
                every change wait two days in public. From {minute(u.ready_at)} anyone can put this one live, and the
                check at the top of this page says which version runs now. The hash of its code:{' '}
                <span className="mono break-all text-ink">{u.wasm_hash}</span>
              </>
            )}
          </p>
        ))}
      </Section>

      <Section id="mock" title="What is simulated">
        <ul className="sheet rows mt-6">
          {[
            [
              'Tax number links',
              'On testnet a demo key approves the link between an account and a tax number. It only accepts numbers that cannot exist. A real register needs a verification provider here.',
            ],
            [
              'Invoices made on this site',
              'They are synthetic and signed with a TEST key. The contract marks every such record. The keys it holds for India’s tax portals are the real, published ones.',
            ],
            [
              'Rupee exchange rate',
              'A fixed rate from a MOCK oracle, because the testnet oracle has no rupee price. Real and euro rates are live.',
            ],
            ['The demo seller', 'Offers invoices on the financier page so that you can try it alone.'],
            ['Bank withdrawals', 'They go to a public test anchor. No bank is contacted.'],
            ['The vault', 'Its rules accept invoices signed with TEST keys, which only a testnet vault should do.'],
            ['Money', 'USDC here is Circle’s testnet token and has no value.'],
          ].map(([name, text]) => (
            <li key={name} className="grid gap-x-8 px-5 py-4 md:grid-cols-[16rem_1fr]">
              <h3>{name}</h3>
              <p className="max-w-[64ch]">{text}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="limits" title="What it cannot do">
        <ul className="mt-6 grid max-w-[68ch] list-disc gap-3 pl-5 text-lg">
          <li>
            A signed QR code stays valid after the invoice is cancelled with the tax office. The contract cannot see
            that, so it waits 24 hours, the time in which India allows a cancellation.
          </li>
          <li>It stops a second sale only among financiers who check this register.</li>
          <li>
            It cannot tell whether a sale happened. The government signs what the seller reports, so a fake sale gets a
            genuine signature. Ask the buyer before you pay.
          </li>
          <li>Checking a signature on-chain publishes the invoice&rsquo;s contents. Use test invoices here.</li>
        </ul>
      </Section>

      <section id="more" aria-labelledby="more-title" className="wrap pt-20">
        <h2 id="more-title">More measurements</h2>
        <p className="mt-3 mb-6 max-w-[62ch] text-ink-2">
          Costs, speed, repeated runs, and the contracts built on the register. Open the one you want to see.
        </p>
        <Folded id="load" title="The same answers on testnet" command="node eval/soak.ts local 100 10">
          <p className="mt-4 max-w-[64ch] text-lg">
            {count(sample.requests)} of those requests were repeated on testnet. {count(sample.same_decision)} got the
            same decision as in the local run. Separately, {soak.accounts} accounts went through {count(soak.cycles)}{' '}
            full cycles in {count(soak.transactions)} transactions. Broken invariants: {soak.violations}. The first of
            three such runs had one answer that could not be explained, and{' '}
            <Out href="https://github.com/Prashant-thakur77/pledge/blob/main/docs/evaluation.md">
              all three are published
            </Out>
            . The sample and this run used <Out href={explorerLink('contract', soak.registry)}>a second register</Out>{' '}
            with the code of version 3, so that a thousand test invoices do not bury what visitors do on the public one.
          </p>
        </Folded>
        <Folded id="real-data" title="Real invoices" command="pnpm test:keys">
          <p className="mt-4 max-w-[64ch] text-lg">
            The contract&rsquo;s parser read {count(accessKeys.keys_checked)} access keys from Brazil&rsquo;s open
            government data for January 2024. {count(accessKeys.damaged_on_purpose)} were damaged on purpose. Wrong
            answers: {accessKeys.mismatches}. Those invoices come from {count(jan.issuers)} companies. Tax numbers are
            pseudonymised before they enter the repository.
          </p>
        </Folded>
        <Folded
          id="price"
          title="An exchange rate that one feed cannot move"
          command="node eval/price_guard_check.ts testnet"
        >
          <p className="mt-4 max-w-[64ch] text-lg">
            The register caps an advance at the invoice&rsquo;s value in dollars, so a wrong rate would let a seller
            borrow too much. The price guard takes the middle of {guard.real.sources.length} euro prices from two
            providers, which were {(guard.real.spread_bps / 100).toFixed(2)}% apart. With a MOCK feed added that answers
            double, it refuses to give a price at all.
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
                <Tx hash={feed.propose_tx} />, and <Tx hash={feed.execute_tx} /> carried it out after two days in
                public.
              </>
            ) : (
              <>
                Two of three keys proposed in <Tx hash={feed.propose_tx} /> that the register reads euro prices from the
                guard. Every change waits two days in public, and anyone can put this one live from{' '}
                {minute(feed.ready_at)}. Until somebody does, euro prices come from Reflector alone.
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
            One RSA-2048 check takes {count(cost.verify.instructions)} instructions, {cost.verify.percent_of_limit}% of
            what a transaction may use. Reading the invoice as well brings it to {cost.verify_parse.percent_of_limit}%.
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
            Visitors try the site with test USDC from a demo treasury, and the cover pool and the vault lend from their
            own capital. These figures are read from the contracts when you open the page, not from a result file. If
            one runs low, a visitor&rsquo;s step can fail for that reason alone.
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
            price. A second contract swaps a buyer&rsquo;s MOCK rupee tokens for exactly what is owed and pays the
            register in one transaction. Refusals that moved money: {lp.refusals_moved_money}.
          </p>
          <Run name="The note trade" steps={nm.steps} />
          <Run name="The local-currency payment" steps={lp.steps} />
        </Folded>
        <Folded
          id="cover"
          title="A payment record, and cover priced from it"
          command="node eval/cover_check.ts testnet"
        >
          <p className="mt-4 max-w-[64ch] text-lg">
            A passport contract counts, for each buyer and seller, the financed invoices paid by their date, seen
            overdue, paid late or disputed. A cover pool prices insurance from that count:{' '}
            {(cv.cover.rate_bps / 100).toFixed(2)}% for a buyer who had paid on time, against{' '}
            {(cv.cover.new_buyer_rate_bps / 100).toFixed(2)}% for a new one. When the buyer was late, the claim paid the
            financier and moved the invoice to the pool in one transaction, and the late payment then went to the pool.
          </p>
          <Run name="The recorded run" steps={cv.steps} />
        </Folded>
        <Folded id="accounts" title="Two contract accounts" command="node eval/accounts_check.ts testnet">
          <p className="mt-4 max-w-[64ch] text-lg">
            A buyer account checks an ML-DSA-44 signature, added to the network in protocol {acc.protocol_version},
            before it confirms an invoice. An agent account lets its key pay only listed payees, up to{' '}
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
            {x402.price_usdc} USDC, paid over x402 without an account. The ledger confirmed {x402.confirmed_on_ledger}{' '}
            of {x402.payments} payments, half of them within {x402.seconds.p50} seconds. It stopped when its budget was
            used up. The decisions follow fixed rules, not a language model.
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
    </>
  );
}
