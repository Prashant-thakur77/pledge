import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import deployment from '../../../../../deployments/testnet.json';
import { Audit, TxLink as Tx } from '@/components/audit';
import { Run } from '@/components/run';
import { PageHead } from '@/components/ui';
import { count, day } from '@/lib/format';
import { KINDS, SYSTEMS, SYSTEM_NAMES, percent } from '@/lib/story';
import { fraud, race, replay, twoLenders } from '@/lib/results';
import { Contracts, ours } from './contracts';
import { Measurements } from './measurements';
import { In, Out, Section, Table } from './parts';

export const metadata: Metadata = {
  title: 'Evidence',
  description: 'Contracts, transactions, measurements and everything that is simulated.',
};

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
      <Contracts />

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

      <Measurements />
    </>
  );
}
