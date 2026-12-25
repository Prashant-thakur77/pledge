import type { Metadata } from 'next';
import Link from 'next/link';
import { Reveal, SectionHead } from '@/components/reveal';
import { Seal } from '@/components/seal';
import { count } from '@/lib/format';
import { fraud } from '@/lib/results';
import { KINDS, SYSTEMS, SYSTEM_NAMES, percent } from '@/lib/story';

export const metadata: Metadata = {
  title: 'Fraud',
  description:
    'What the register catches in a month of real invoices, what it stops by mistake, and what it cannot catch.',
};

const src = (href: string, text: string) => (
  <a className="link" href={href}>
    {text}
  </a>
);

export default function Fraud() {
  const month = fraud.months['202402'];
  const { systems } = month;
  const missed = KINDS.filter(([k]) => systems.pledge_signed.by_kind[k].percent < 50);
  return (
    <>
      <header className="on-khata bg-khata text-khata-ink">
        <div className="wrap grid items-end gap-10 pt-16 pb-20 md:grid-cols-[1fr_auto] md:pt-24">
          <div>
            <p className="tag">Fraud</p>
            <h1 className="display mt-5 max-w-[13ch]">The second sale is refused</h1>
            <p className="lead mt-7 max-w-[46ch] text-khata-quiet">
              What the register catches in a month of real invoices, what it stops by mistake, and what it cannot catch.
            </p>
          </div>
          <div className="hidden md:block">
            <Seal id="/fraud" size={220} engrave className="text-khata-quiet" />
          </div>
        </div>
      </header>

      <Reveal as="section" className="wrap grid gap-12 pt-24 lg:grid-cols-[0.9fr_1.1fr]" aria-labelledby="case">
        <SectionHead tag="The case" id="case" className="max-w-[13ch]">
          The same invoice, sold at two prices
        </SectionHead>
        <div className="grid content-start gap-5 text-lg leading-relaxed">
          <p>
            First Brands filed for bankruptcy on 28 September 2025 with about <strong>$2.3 billion</strong> in{' '}
            {src(
              'https://www.willkie.com/publications/2026/01/first-brands-how-to-avoid-being-two-timed-by-your-collateral',
              'factoring liabilities',
            )}
            .
          </p>
          <p>
            US prosecutors describe an invoice for <strong>$8,976.24</strong>. It was sold to one factor as $17,826.26
            and three days later to another as{' '}
            {src(
              'https://www.truckpartsandservice.com/business/finance/article/15820570/prosecutors-reveal-details-of-multibillion-dollar-fraud-at-first-brands',
              '$463,734.92',
            )}
            . These are allegations.
          </p>
          <p>Each factor checked the invoice on its own. Neither could see that the other had already paid for it.</p>
        </div>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="test">
        <SectionHead tag="The test" id="test" className="max-w-[18ch]">
          A month of real invoices, with frauds mixed in
        </SectionHead>
        <p className="lead mt-5 max-w-[56ch] text-ink-2">
          {count(month.honest)} real invoices from Brazil&rsquo;s open government data, February 2024, with{' '}
          {count(fraud.frauds_per_kind)} frauds of each kind added. The compiled contract answered every request. The
          other three columns are models of the checks lenders can use today. The signed documents carry a TEST key.
        </p>
        <p className="mt-6 max-w-[60ch] border-l-4 border-ink pl-5 text-lg">
          A shared list of sellers and invoice numbers already stops no honest seller, and it caught{' '}
          {percent(systems.b2_number.caught_percent)} of the planted fraud, nine kinds in equal numbers. Checking the
          signature as well caught {percent(systems.pledge_signed.caught_percent)}, and still stopped no honest seller.
          That difference comes from the signature. What the contract adds is that nobody can skip the check, and that
          in USDC the payment depends on it.
        </p>
        <p className="mt-8 text-[0.9rem] text-ink-2 sm:hidden" aria-hidden="true">
          Swipe the table sideways for the other registers &rarr;
        </p>
        <div
          className="sheet scrolls mt-3 overflow-x-auto sm:mt-10"
          tabIndex={0}
          role="region"
          aria-label="Share of requests stopped"
        >
          <table className="w-full min-w-3xl table-fixed text-left">
            <thead>
              <tr>
                <th scope="col" className="head w-[26%] border-b border-rule px-4 py-3 align-bottom">
                  Stopped
                </th>
                {SYSTEMS.map((s) => (
                  <th key={s} scope="col" className="head border-b border-rule px-4 py-3 align-bottom">
                    {SYSTEM_NAMES[s]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="rows">
              {(
                [
                  ['All fraud caught', (k: (typeof SYSTEMS)[number]) => systems[k].caught_percent],
                  ['Honest requests stopped', (k: (typeof SYSTEMS)[number]) => systems[k].false_block_percent],
                ] as const
              ).map(([name, of]) => (
                <tr key={name}>
                  <th scope="row" className="px-4 py-3 font-semibold">
                    {name}
                  </th>
                  {SYSTEMS.map((s) => (
                    <td key={s} className="figure px-4 py-3 font-semibold">
                      {percent(of(s))}
                    </td>
                  ))}
                </tr>
              ))}
              {KINDS.map(([kind, name]) => (
                <tr key={kind}>
                  <th scope="row" className="px-4 py-3 font-normal">
                    {name}
                  </th>
                  {SYSTEMS.map((s) => {
                    const p = systems[s].by_kind[kind].percent;
                    return (
                      <td key={s} className="figure px-4 py-3">
                        <span className="block">{percent(p)}</span>
                        <span className="mt-1 block h-1 bg-inset" aria-hidden="true">
                          <span
                            className={`block h-1 ${s.startsWith('pledge') ? 'bg-ink' : 'bg-ink-2'}`}
                            style={{ width: `${p}%` }}
                          />
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="honest">
        <SectionHead tag="The cost" id="honest" className="max-w-[18ch]">
          Honest sellers stopped by mistake
        </SectionHead>
        <p className="lead mt-5 max-w-[54ch] text-ink-2">
          A register that stops every fraud by stopping everyone is no use. This is the share of honest requests each
          one refused, beside the share of all fraud it caught.
        </p>
        <dl className="mt-10 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-5">
          {SYSTEMS.map((s) => (
            <div key={s} className="rise border-t-2 border-ink pt-4">
              <dt className="text-ink-2 lg:min-h-[3.2em]">{SYSTEM_NAMES[s]}</dt>
              <dd
                className={`figure mt-2 text-[2.6rem] leading-none font-semibold [font-stretch:112%] ${systems[s].false_block_percent > 5 ? 'text-red' : ''}`}
              >
                {percent(systems[s].false_block_percent)}
              </dd>
              <dd className="mt-3 text-ink-2">
                of honest requests stopped; caught{' '}
                <span className="figure text-ink">{percent(systems[s].caught_percent)}</span> of all fraud
              </dd>
            </div>
          ))}
        </dl>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="limits">
        <SectionHead tag="What it misses" id="limits" className="max-w-[18ch]">
          What it cannot catch
        </SectionHead>
        <div className="mt-10 grid gap-10 md:grid-cols-2">
          {missed.map(([kind, name]) => (
            <div key={kind} className="rise border-l-4 border-red bg-red-wash px-6 py-5">
              <h3>{name}</h3>
              <p className="mt-2">
                PLEDGE caught{' '}
                <span className="figure font-semibold">{percent(systems.pledge_signed.by_kind[kind].percent)}</span> of
                these.
                {kind === 'reissued' &&
                  ' A seller who makes a second genuine invoice for one sale gets a new government signature and a new key.'}
                {kind === 'collusion' &&
                  ' The government signs what the seller reports. If the sale never happened, the signature is genuine all the same. Ask the buyer before you pay.'}
              </p>
            </div>
          ))}
        </div>
        <p className="lead mt-10 max-w-[58ch] text-ink-2">
          Nothing here catches a second genuine invoice for one sale without also stopping honest sellers. Financiers
          still need to know their sellers.
        </p>
        <p className="mt-6 flex flex-wrap gap-x-8 gap-y-2">
          <a className="link" href="https://github.com/Prashant-thakur77/pledge/blob/main/docs/evaluation.md">
            Method and caveats
          </a>
          <a className="link" href="https://github.com/Prashant-thakur77/pledge/blob/main/docs/threat-model.md">
            Threat model
          </a>
          <Link className="link" href="/evidence#fraud">
            The same table on the evidence page
          </Link>
        </p>
      </Reveal>
    </>
  );
}
