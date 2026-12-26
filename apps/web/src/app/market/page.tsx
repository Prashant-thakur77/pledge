import type { Metadata } from 'next';
import Link from 'next/link';
import { explorerLink } from '@pledge/sdk';
import { Reveal, SectionHead } from '@/components/reveal';
import { Fold, Run } from '@/components/run';
import { StoryHead } from '@/components/story';
import { KeeperLive } from '@/components/keeper-live';
import { PremiumMath } from '@/components/premium-math';
import { VaultDesk } from '@/components/vault-desk';
import { exact } from '@/lib/cover-math';
import { count, financier } from '@/lib/format';
import { cover as cv, giftCity as gc, notesVault as nv, race } from '@/lib/results';

export const metadata: Metadata = {
  title: 'Who needs it',
  description:
    'Lenders abroad who finance exporters in India: how many there are, what changes for them, what would stop it, and what is already built on the register.',
};

const pct = (bps: number) => `${bps / 100}%`;
const src = (href: string, text: string) => (
  <a className="link" href={href}>
    {text}
  </a>
);

const abroad = gc.lenders.filter((l) => l.from !== 'India');
const fromAbroad = {
  lenders: abroad.reduce((n, l) => n + l.active, 0),
  share: Math.round((100 * abroad.reduce((n, l) => n + l.usd_million, 0)) / gc.total.usd_million),
};
/** In US dollars, to the nearest thousand. */
const averageDeal = Math.round((gc.total.usd_million * 1_000) / gc.total.deals) * 1_000;
const most = Math.max(...gc.lenders.map((l) => l.usd_million));

/** What a lender can do with it, in the order in which it gets more from it. */
const STEPS = [
  [
    'Alone, today',
    <>
      Drop a month of Indian e-invoices into{' '}
      <Link className="link" href="/check">
        the pile check
      </Link>
      . It shows which signatures are genuine, which amounts were changed, and which invoices came in twice. The
      government&rsquo;s free phone app checks a QR code with the camera, which is enough for one invoice.
    </>,
    'Works on real invoices from the two government portals',
  ],
  [
    'With one other lender',
    <>
      Both{' '}
      <Link className="link" href="/factor">
        take each invoice in the register
      </Link>
      , then pay by bank as they do now. Whoever takes it second is refused. The money never passes through PLEDGE.
    </>,
    'Works on testnet, where records are worth nothing',
  ],
  [
    'In USDC',
    <>
      Taking the invoice and paying the seller become{' '}
      <Link className="link" href="/twice">
        one transaction
      </Link>
      , so nobody fits in between. For a seller in India it is open whether that is allowed.
    </>,
    'Works on testnet, with test money',
  ],
] as const;

export default function Market() {
  const split = nv.steps.findIndex((s) => s.outcome === 'PLEDGED');
  const v = nv.vault,
    p = nv.vault_policy;
  const holders = Object.entries(nv.notes.payouts);
  const points = [
    ['Before', v.before],
    ['After the deposit', v.after_deposit],
    ['After financing', v.after_finance],
    ['After the buyer paid', v.after_payment],
  ] as const;
  return (
    <>
      <StoryHead tag="Who needs it" title="Lenders in five countries, one register" seal="/market" ink="text-taken">
        <p>
          Made first for lenders abroad who finance exporters in India. The rules of the platforms they use{' '}
          {src(
            'https://github.com/Prashant-thakur77/pledge/blob/main/docs/market.md#what-does-not-fit-yet',
            'say nothing about an invoice that is financed twice',
          )}
          . India&rsquo;s tax authority signs the invoices of most larger companies, so the first lender can check one
          without asking anybody to join.
        </p>
      </StoryHead>

      <Reveal as="section" className="wrap grid gap-12 lg:grid-cols-[0.8fr_1.2fr]" aria-labelledby="first">
        <div>
          <SectionHead tag="The first users" id="first" className="max-w-[16ch]">
            {fromAbroad.lenders} lenders from abroad, in one quarter
          </SectionHead>
          <p className="lead mt-5 max-w-[42ch] text-ink-2">
            GIFT City is India&rsquo;s international financial centre. On its {gc.platforms} licensed platforms{' '}
            {gc.total.active} lenders financed {gc.total.deals} deals from {gc.issue}. Those from abroad put in{' '}
            {fromAbroad.share}% of the money.
          </p>
          <p className="mt-5 max-w-[48ch] text-ink-2">
            It is a small market. The total financed there since the start nearly doubled in a year, from{' '}
            {gc.since_the_start_usd_million.september_2025} to {gc.since_the_start_usd_million.september_2026} million
            US dollars. Its lenders are few enough to talk to one by one. None of them uses PLEDGE yet.
          </p>
          <p className="mt-5 max-w-[48ch] text-ink-2">
            Banks in Singapore built{' '}
            {src('https://abs.org.sg/docs/library/tfr-faqs-12sep23.pdf', 'a registry of their own')} to find trades that
            two of them finance. It answers the banks that take part there, and not a lender in the next country.
          </p>
        </div>
        <div className="min-w-0">
          <div className="sheet scrolls overflow-x-auto" tabIndex={0} role="region" aria-label="Lenders by country">
            <table className="w-full text-left">
              <thead>
                <tr>
                  {['Lender from', 'Lenders', 'Deals', 'Million US dollars'].map((h) => (
                    <th key={h} scope="col" className="head border-b border-rule px-4 py-3">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="rows">
                {gc.lenders.map((l) => (
                  <tr key={l.from}>
                    <th scope="row" className="px-4 py-3 font-semibold">
                      {l.from}
                    </th>
                    <td className="figure px-4 py-3">{l.active}</td>
                    <td className="figure px-4 py-3">{l.deals}</td>
                    <td className="px-4 py-3">
                      <span className="flex items-center gap-3">
                        <span className="figure w-12 shrink-0">{l.usd_million.toFixed(2)}</span>
                        <span aria-hidden="true" className="hidden h-3 flex-1 sm:block">
                          <span
                            className={`block h-full ${l.from === 'India' ? 'bg-ink-2' : 'bg-taken'}`}
                            style={{ width: `${(100 * l.usd_million) / most}%` }}
                          />
                        </span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-[0.95rem] text-ink-2">
            Published by {src(gc.source, 'the regulator')}, issue of {gc.issue}, {gc.where}. Not measured by us.
          </p>
        </div>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="start">
        <SectionHead tag="How a lender starts" id="start" className="max-w-[18ch]">
          Useful to the first one, better with a second
        </SectionHead>
        <ol className="mt-10 border-t-2 border-ink">
          {STEPS.map(([when, what, state], i) => (
            <li
              key={when}
              className="rise grid gap-x-10 gap-y-1 border-b border-rule py-6 md:grid-cols-[3rem_15rem_1fr_15rem] md:items-baseline"
            >
              <span className="figure text-3xl font-semibold [font-stretch:115%]">{i + 1}</span>
              <h3>{when}</h3>
              <p className="max-w-[56ch]">{what}</p>
              <p className="text-[0.95rem] text-ink-2">{state}</p>
            </li>
          ))}
        </ol>
      </Reveal>

      <Reveal as="section" className="wrap grid gap-x-12 gap-y-12 pt-28 md:grid-cols-3" aria-label="The hard questions">
        <div className="rise border-t-2 border-ink pt-5">
          <h2 className="text-[1.7rem]!">Why not a database?</h2>
          <p className="mt-3 text-ink-2">
            A database can say that an invoice is free. It cannot stop you from paying for one that was sold a second
            ago. Here the payment itself takes the invoice: {race.lenders} lenders{' '}
            <Link className="link text-ink" href="/twice#race">
              paid at once
            </Link>
            , one was accepted, and the others kept their money. Lenders who compete can all write to it, and none of
            them runs it.
          </p>
        </div>
        <div className="rise border-t-2 border-ink pt-5">
          <h2 className="text-[1.7rem]!">Who pays for it?</h2>
          <p className="mt-3 text-ink-2">
            Nobody yet. A lookup is free, and the contract takes no fee and holds no money. On testnet a program can{' '}
            <Link className="link text-ink" href="/build#http">
              buy a fuller answer
            </Link>
            , which tests the payment and is not a business.
          </p>
          <p className="mt-3 text-ink-2">
            The average deal above was about {count(averageDeal)} US dollars, and one invoice sold twice costs a lender
            about that much. So we would try a small fee for each invoice a lender takes, and keep asking free. No
            lender has agreed to a price.
          </p>
        </div>
        <div className="rise border-t-2 border-ink pt-5">
          <h2 className="text-[1.7rem]!">What would stop it?</h2>
          <p className="mt-3 text-ink-2">
            A register with one lender refuses nobody else&rsquo;s invoice. A record here is not a legal filing, so a
            lender files in the central registry as well. And private services already compare invoices for the lenders
            who sign up to them. One is offered to banks worldwide. They warn a lender; as far as we found, none of them
            is part of the payment.
          </p>
        </div>
      </Reveal>
      <p className="wrap mt-8">
        <a className="link" href="https://github.com/Prashant-thakur77/pledge/blob/main/docs/market.md">
          The whole market study, with its sources and what does not fit yet
        </a>
      </p>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="built">
        <SectionHead tag="Built on the register" id="built" className="max-w-[16ch]">
          An invoice you can pass on
        </SectionHead>
        <p className="lead mt-5 max-w-[58ch] text-ink-2">
          Once one financier holds an invoice, the claim can be split into notes and handed on, a pool that anyone funds
          can take it, or its holder can insure it against the buyer not paying. Each is a separate contract that calls
          the register, and each ran on testnet.
        </p>
      </Reveal>

      <Reveal as="section" className="wrap grid gap-12 pt-20 lg:grid-cols-[0.85fr_1.15fr]" aria-labelledby="notes">
        <div>
          <SectionHead tag="Receivable notes" id="notes" className="max-w-[12ch]">
            One invoice, many holders
          </SectionHead>
          <p className="lead mt-5 max-w-[42ch] text-ink-2">
            The financier turns a held invoice into notes, one for each unit still owed. The register then pays the
            note, and every holder redeems a share of what came in. A second note for the same invoice is refused, so a
            claim cannot be sold twice this way either.
          </p>
          <p className="mt-6 text-[0.95rem] text-ink-2">
            Factory{' '}
            <a className="link mono" href={explorerLink('contract', nv.contracts.notes)}>
              {nv.contracts.notes.slice(0, 10)}
            </a>{' '}
            &middot; note{' '}
            <a className="link mono" href={explorerLink('contract', nv.contracts.note)}>
              {nv.contracts.note.slice(0, 10)}
            </a>
          </p>
        </div>
        <div>
          <p className="tag">Who got what when the buyer paid {nv.notes.owed_usdc} USDC</p>
          <div className="mt-4 border-t-2 border-ink">
            {holders.map(([who, h]) => (
              <div key={who} className="grid grid-cols-[1fr_auto_auto] items-baseline gap-6 border-b border-rule py-5">
                <span className="text-[1.15rem] font-semibold">{financier(who)}</span>
                <span className="figure text-ink-2">{h.notes} notes</span>
                <span className="figure text-[1.6rem] font-semibold [font-stretch:110%]">{h.paid_usdc} USDC</span>
              </div>
            ))}
          </div>
          <p className="mt-4 text-[0.95rem] text-ink-2">
            Each holder redeemed alone, in any order. Each got the share their notes stand for.
          </p>
        </div>
      </Reveal>
      <div className="wrap">
        <Run className="mt-10" name="The notes run on testnet" steps={nv.steps.slice(split)} />
      </div>

      <Reveal as="section" className="wrap grid gap-12 pt-28 lg:grid-cols-[0.85fr_1.15fr]" aria-labelledby="vault">
        <div>
          <SectionHead tag="The vault" id="vault" className="max-w-[12ch]">
            A pool with its rules on chain
          </SectionHead>
          <p className="lead mt-5 max-w-[42ch] text-ink-2">
            Depositors put in USDC and receive shares. Anyone can ask the vault to finance an invoice; the contract pays
            only if the invoice meets the rules fixed when the vault was made, and takes the register&rsquo;s lock in
            the same transaction.
          </p>
          <dl className="mt-8 grid gap-0 border-t border-ink text-[0.98rem]">
            {[
              ['Proof', 'a government signature, L3'],
              ['Advance', `${pct(p.min_advance_bps)} to ${pct(p.max_advance_bps)} of what is owed`],
              [
                'One seller at most',
                `${pct(p.max_seller_bps)} of the vault, up to ${exact(BigInt(p.max_seller))} USDC`,
              ],
              ['Longest term', `${p.max_term_days} days`],
              ['TEST keys', p.allow_test_keys ? 'accepted on testnet' : 'refused'],
            ].map(([k, val]) => (
              <div key={k} className="grid grid-cols-[11rem_1fr] border-b border-rule py-2.5">
                <dt className="text-ink-2">{k}</dt>
                <dd>{val}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 text-[0.95rem] text-ink-2">
            Vault{' '}
            <a className="link mono" href={explorerLink('contract', nv.contracts.vault)}>
              {nv.contracts.vault.slice(0, 10)}
            </a>
          </p>
        </div>
        <div>
          <p className="tag">What one share was worth</p>
          <div className="mt-4 border-t-2 border-ink">
            {points.map(([when, at]) => (
              <div key={when} className="grid grid-cols-[1fr_auto_auto] items-baseline gap-6 border-b border-rule py-4">
                <span>{when}</span>
                <span className="figure text-ink-2">{at.total_assets_usdc} USDC held</span>
                <span className="figure text-[1.35rem] font-semibold">{Number(at.usdc_per_share).toFixed(4)}</span>
              </div>
            ))}
          </div>
          <p className="mt-4 text-[0.95rem] text-ink-2">
            The vault advanced {v.advance_usdc} USDC on an invoice owed {v.owed_usdc}. When the buyer paid, the
            depositor&rsquo;s {v.deposit_usdc} USDC became {v.redeemed_usdc}.
          </p>
        </div>
      </Reveal>
      <div className="wrap">
        <Run className="mt-10" name="The vault run on testnet" steps={nv.steps.slice(0, split)} />
      </div>
      <VaultDesk />

      <Reveal as="section" className="wrap grid gap-12 pt-28 lg:grid-cols-[0.85fr_1.15fr]" aria-labelledby="cover">
        <div className="min-w-0">
          <SectionHead tag="Insuring the payment" id="cover" className="max-w-[13ch]">
            Cover priced by a payment record
          </SectionHead>
          <p className="lead mt-5 max-w-[42ch] text-ink-2">
            A passport keeps each buyer&rsquo;s payment record. Every entry is a reading of the register: paid while the
            ledger clock was still before the due date, or unpaid after it. Anyone can take the reading. Invented paper
            is refused: a buyer gets a record only from invoices that a government or the buyer signed.
          </p>
          <p className="mt-5 max-w-[48ch] text-ink-2">
            A cover pool sells insurance on financed invoices at a rate set by that record. If the buyer has not paid a
            set time after the due date ({cv.rules.wait} seconds on testnet), the holder claims: the pool pays and takes
            the invoice over in the register, so a late payment comes to the pool. It covers the advance on record, not
            the amount written on the invoice, and risks a set amount on any one buyer or seller. If the financier paid
            the seller by bank, the register did not see that money, and the pool cannot tell.{' '}
            <a className="link" href="https://github.com/Prashant-thakur77/pledge/blob/main/docs/cover.md#limits">
              Its limits
            </a>
            . While a buyer has an overdue invoice that nobody has seen paid, the pool sells no cover on that buyer.
          </p>
          <dl className="mt-8 grid gap-0 border-t border-ink text-[0.98rem]">
            {[
              ['Pays', `${pct(cv.rules.cover_bps)} of the advance not yet paid back`],
              ['A new buyer', `${pct(cv.rules.base_rate_bps)} of the cover`],
              ['Each paid by its date', `${pct(cv.rules.on_time_credit_bps)} off`],
              ['Each seen overdue', `${pct(cv.rules.late_charge_bps)} on`],
              ['Floor and ceiling', `${pct(cv.rules.min_rate_bps)} and ${pct(cv.rules.max_rate_bps)}`],
              ['Set aside at most', `${pct(cv.rules.max_reserve_bps)} of the pool`],
              [
                'On one buyer or seller',
                `${pct(cv.rules.max_party_bps)} of the pool, up to ${exact(BigInt(cv.rules.max_party))} USDC`,
              ],
              ['Buyers with no name', `the ceiling, and ${cv.rules.unnamed_parties} buyers’ worth for all of them`],
            ].map(([k, val]) => (
              <div key={k} className="grid grid-cols-[11rem_1fr] border-b border-rule py-2.5">
                <dt className="text-ink-2">{k}</dt>
                <dd>{val}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 text-[0.95rem] text-ink-2">
            Passport{' '}
            <a className="link mono" href={explorerLink('contract', cv.contracts.passport)}>
              {cv.contracts.passport.slice(0, 10)}
            </a>{' '}
            &middot; pool{' '}
            <a className="link mono" href={explorerLink('contract', cv.contracts.cover)}>
              {cv.contracts.cover.slice(0, 10)}
            </a>
          </p>
          <KeeperLive />
        </div>
        <div className="min-w-0">
          <p className="tag">One buyer&rsquo;s record, as the passport wrote it</p>
          <div
            className="sheet scrolls mt-4 overflow-x-auto"
            tabIndex={0}
            role="region"
            aria-label="The buyer's payment record"
          >
            <table className="w-full text-left">
              <thead>
                <tr>
                  {['', 'Financed', 'Paid by the date', 'Overdue', 'Paid late'].map((h) => (
                    <th key={h} scope="col" className="head border-b border-rule px-4 py-3">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="rows">
                {(
                  [
                    ['Before', cv.history.before],
                    ['After the first invoice', cv.history.after_first_payment],
                    ['After the second', cv.history.after],
                  ] as const
                ).map(([when, h]) => (
                  <tr key={when}>
                    <th scope="row" className="px-4 py-3 font-normal">
                      {when}
                    </th>
                    {[h.financed, h.paid_by_due, h.overdue, h.paid_late].map((n, i) => (
                      <td key={i} className="figure px-4 py-3">
                        {n}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <dl className="mt-6 border-t-2 border-ink">
            {[
              [
                'Cover',
                `${cv.cover.covered_usdc} USDC for ${cv.cover.premium_usdc} USDC: ${pct(cv.cover.rate_bps)}, not the ${pct(cv.cover.new_buyer_rate_bps)} a new buyer pays`,
              ],
              ['Claim', `${cv.cover.paid_out_usdc} USDC to the financier, same transaction as the takeover`],
              ['Late payment', `${cv.cover.recovered_usdc} USDC to the pool`],
              ['Next cover', `none while the buyer was late, then at ${pct(cv.cover.rate_after_late_bps)}`],
              [
                'Underwriter',
                `${cv.underwriter.deposit_usdc} USDC in, ${cv.underwriter.redeemed_usdc} out: other buyers still owe the pool ${cv.pool.owed_by_buyers_usdc}, and who leaves early gives up a share of that`,
              ],
            ].map(([k, val]) => (
              <div key={k} className="grid grid-cols-[8rem_1fr] items-baseline gap-6 border-b border-rule py-4">
                <dt className="text-ink-2">{k}</dt>
                <dd className="figure text-[1.1rem]">{val}</dd>
              </div>
            ))}
          </dl>
        </div>
      </Reveal>
      <div className="wrap">
        <Run className="mt-10" name="The cover run on testnet" steps={cv.steps} />
        <Fold className="" title="What to know about this run">
          <ul className="mt-4 grid max-w-[70ch] gap-3 text-ink-2">
            {cv.caveats.map((c) => (
              <li key={c} className="border-l-2 border-rule pl-4">
                {c}
              </li>
            ))}
          </ul>
        </Fold>
        <h3 id="price" className="mt-16 text-[1.6rem] font-semibold">
          Work out a premium
        </h3>
        <p className="mt-3 max-w-[60ch] text-ink-2">
          The same sums the pool runs when it quotes, in whole units of 0.0000001 USDC. Change the record and watch the
          rate move. The recorded run above is where it starts: one invoice paid by its date, then an advance of{' '}
          {exact(BigInt(cv.cover.advance_units))} USDC on the next.
        </p>
        <PremiumMath
          rules={cv.rules}
          recorded={{
            advance: exact(BigInt(cv.cover.advance_units)),
            paid_by_due: cv.history.after_first_payment.paid_by_due,
          }}
        />
      </div>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="also">
        <SectionHead tag="Also tried on testnet" id="also" className="max-w-[18ch]">
          Selling a note, and paying in local money
        </SectionHead>
        <p className="lead mt-5 max-w-[62ch] text-ink-2">
          A note is an ordinary Stellar token, so a Soroswap pool can trade it, and a buyer who holds another currency
          can pay through a swap in the same transaction. We ran each once, in small pools that we filled ourselves. The{' '}
          <Link className="link text-ink" href="/evidence#exchange">
            transactions are on the evidence page
          </Link>
          .
        </p>
        <Fold title="What to know about these runs">
          <ul className="mt-4 grid max-w-[70ch] gap-3 text-ink-2">
            {nv.caveats.map((c) => (
              <li key={c} className="border-l-2 border-rule pl-4">
                {c}
              </li>
            ))}
          </ul>
        </Fold>
        <p className="mt-8 flex flex-wrap gap-x-8 gap-y-2">
          <a className="link" href="https://github.com/Prashant-thakur77/pledge/blob/main/docs/notes-and-vault.md">
            How the notes and the vault work, and what each call costs
          </a>
          <a className="link" href="https://github.com/Prashant-thakur77/pledge/blob/main/docs/soroswap.md">
            Trading notes and paying in local money
          </a>
          <Link className="link" href="/build">
            Build your own on the register
          </Link>
        </p>
        <p className="mt-4 text-ink-2">
          Repeat it: <code className="mono text-ink">node eval/notes_vault_check.ts testnet</code>,{' '}
          <code className="mono text-ink">node eval/soroswap_check.ts testnet</code> and{' '}
          <code className="mono text-ink">node eval/cover_check.ts testnet</code>
        </p>
      </Reveal>
    </>
  );
}
