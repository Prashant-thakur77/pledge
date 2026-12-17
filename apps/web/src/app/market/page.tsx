import type { Metadata } from 'next';
import Link from 'next/link';
import { TxLink as Tx } from '@/components/audit';
import { Reveal, SectionHead } from '@/components/reveal';
import { StoryHead } from '@/components/story';
import { VaultDesk } from '@/components/vault-desk';
import { count } from '@/lib/format';
import { localPay as lp, noteMarket as nm, notesVault as nv } from '@/lib/results';

export const metadata: Metadata = { title: 'Market', description: 'Financed invoices split into notes that holders redeem pro rata, and a vault anyone can fund that finances only invoices meeting its rules.' };

const ACCEPTED = new Set(['DEPOSITED', 'FINANCED', 'PAID', 'SETTLED', 'REDEEMED', 'PLEDGED', 'ISSUED', 'TRANSFERRED', 'POOL OPENED', 'BOUGHT', 'POOL CLOSED']);
const explorer = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;
const pct = (bps: number) => `${bps / 100}%`;

function Steps({ steps }: { steps: readonly { step: string; outcome: string; hash: string }[] }) {
  return (
    <ol className="sheet rows mt-10">
      {steps.map((s) => (
        <li key={s.hash} className="grid gap-x-8 gap-y-1 px-5 py-4 md:grid-cols-[1fr_11rem_8rem] md:items-baseline">
          <span>{s.step}</span>
          <span className={`mono ${!ACCEPTED.has(s.outcome) ? 'text-red' : ['FINANCED', 'PLEDGED', 'ISSUED'].includes(s.outcome) ? 'text-taken' : ''}`}>{s.outcome}</span>
          <Tx hash={s.hash} refused={!ACCEPTED.has(s.outcome)} />
        </li>
      ))}
    </ol>
  );
}

export default function Market() {
  const split = nv.steps.findIndex((s) => s.outcome === 'PLEDGED');
  const v = nv.vault, p = nv.vault_policy;
  const holders = Object.entries(nv.notes.payouts);
  const points = [['Before', v.before], ['After the deposit', v.after_deposit], ['After financing', v.after_finance], ['After the buyer paid', v.after_payment]] as const;
  return (
    <>
      <StoryHead tag="Market" title="An invoice you can pass on" seal="/market" ink="text-taken">
        <p>Once one financier holds an invoice, the claim can be split into notes and handed on, or a pool that anyone funds can take it. Both are separate contracts that call the register, and both ran on testnet.</p>
      </StoryHead>

      <Reveal as="section" className="wrap grid gap-12 lg:grid-cols-[0.85fr_1.15fr]" aria-labelledby="notes">
        <div>
          <SectionHead tag="Receivable notes" id="notes" className="max-w-[12ch]">One invoice, many holders</SectionHead>
          <p className="lead mt-5 max-w-[42ch] text-ink-2">
            The financier turns a held invoice into notes, one for each unit still owed. The register then pays the note, and every
            holder redeems a share of what came in. A second note for the same invoice is refused, so a claim cannot be sold twice
            this way either.
          </p>
          <p className="mt-6 text-[0.95rem] text-ink-2">Factory <a className="link mono" href={explorer(nv.contracts.notes)}>{nv.contracts.notes.slice(0, 10)}</a> &middot; note <a className="link mono" href={explorer(nv.contracts.note)}>{nv.contracts.note.slice(0, 10)}</a></p>
        </div>
        <div>
          <p className="tag">Who got what when the buyer paid {nv.notes.owed_usdc} USDC</p>
          <div className="mt-4 border-t-2 border-ink">
            {holders.map(([who, h]) => (
              <div key={who} className="grid grid-cols-[1fr_auto_auto] items-baseline gap-6 border-b border-rule py-5">
                <span className="text-[1.15rem] font-semibold">{who}</span>
                <span className="figure text-ink-2">{h.notes} notes</span>
                <span className="figure text-[1.6rem] font-semibold [font-stretch:110%]">{h.paid_usdc} USDC</span>
              </div>
            ))}
          </div>
          <p className="mt-4 text-[0.95rem] text-ink-2">Each holder redeemed alone, in any order. Each got the share their notes stand for.</p>
        </div>
      </Reveal>
      <div className="wrap"><Steps steps={nv.steps.slice(split)} /></div>

      <Reveal as="section" className="wrap grid gap-12 pt-28 lg:grid-cols-[0.85fr_1.15fr]" aria-labelledby="vault">
        <div>
          <SectionHead tag="The vault" id="vault" className="max-w-[12ch]">A pool with its rules on chain</SectionHead>
          <p className="lead mt-5 max-w-[42ch] text-ink-2">
            Depositors put in USDC and receive shares. Anyone can ask the vault to finance an invoice; the contract pays only if the
            invoice meets the rules fixed when the vault was made, and takes the register&rsquo;s lock in the same transaction.
          </p>
          <dl className="mt-8 grid gap-0 border-t border-ink text-[0.98rem]">
            {[['Lowest level', `L${p.min_level}, signature checked`], ['Largest advance', `${pct(p.max_advance_bps)} of what is owed`], ['One seller at most', `${pct(p.max_seller_bps)} of the vault`], ['Longest term', `${p.max_term_days} days`], ['TEST keys', p.allow_test_keys ? 'accepted on testnet' : 'refused']].map(([k, val]) => (
              <div key={k} className="grid grid-cols-[11rem_1fr] border-b border-rule py-2.5"><dt className="text-ink-2">{k}</dt><dd>{val}</dd></div>
            ))}
          </dl>
          <p className="mt-6 text-[0.95rem] text-ink-2">Vault <a className="link mono" href={explorer(nv.contracts.vault)}>{nv.contracts.vault.slice(0, 10)}</a></p>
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
          <p className="mt-4 text-[0.95rem] text-ink-2">The vault advanced {v.advance_usdc} USDC on an invoice owed {v.owed_usdc}. When the buyer paid, the depositor&rsquo;s {v.deposit_usdc} USDC became {v.redeemed_usdc}.</p>
        </div>
      </Reveal>
      <div className="wrap"><Steps steps={nv.steps.slice(0, split)} /></div>
      <VaultDesk />

      <Reveal as="section" className="wrap grid gap-12 pt-28 lg:grid-cols-[0.85fr_1.15fr]" aria-labelledby="trade">
        <div>
          <SectionHead tag="A price for a note" id="trade" className="max-w-[13ch]">Notes traded on an exchange</SectionHead>
          <p className="lead mt-5 max-w-[42ch] text-ink-2">
            A note is an ordinary Stellar token, so an exchange pool takes it without a new contract. The financier opened a
            note/USDC pool on Soroswap, a second wallet bought notes from it, and both were paid in full when the buyer paid.
          </p>
          <p className="mt-6 max-w-[48ch] text-[0.95rem] text-ink-2">
            We opened the pool and chose its starting price of {nm.pool_seed.price_usdc_per_note} USDC a note. The yield below is
            what the price stands for, not what anyone earned: the buyer paid minutes later.
          </p>
          <p className="mt-6 text-[0.95rem] text-ink-2">Note <a className="link mono" href={explorer(nm.contracts.note)}>{nm.contracts.note.slice(0, 10)}</a> &middot; pool <a className="link mono" href={explorer(nm.contracts.pair)}>{nm.contracts.pair.slice(0, 10)}</a></p>
        </div>
        <div>
          <p className="tag">One trade, {nm.invoice.days_to_due_at_trade} days before the invoice was due</p>
          <dl className="mt-4 border-t-2 border-ink">
            {[
              ['Bought', `${Number(nm.trade.notes_bought).toFixed(2)} notes for ${nm.trade.usdc_paid} USDC`],
              ['Price', `${nm.trade.price_usdc_per_note} USDC a note, ${nm.trade.discount_to_face_pct}% below what it repays`],
              ['Stands for', `${nm.trade.implied_simple_annual_yield_pct}% a year, simple`],
              ['Paid back', `${Number(nm.payouts['The second wallet'].paid_usdc).toFixed(2)} USDC when the buyer paid`],
            ].map(([k, val]) => (
              <div key={k} className="grid grid-cols-[8rem_1fr] items-baseline gap-6 border-b border-rule py-4"><dt className="text-ink-2">{k}</dt><dd className="figure text-[1.1rem]">{val}</dd></div>
            ))}
          </dl>
          <p className="mt-4 text-[0.95rem] text-ink-2">The pool was small. Buying half of it would have cost {nm.quote_for_half_the_pool.price_usdc_per_note.toFixed(2)} USDC a note, so this shows the plumbing, not a market.</p>
        </div>
      </Reveal>
      <div className="wrap"><Steps steps={nm.steps} /></div>

      <Reveal as="section" className="wrap grid gap-12 pt-28 lg:grid-cols-[0.85fr_1.15fr]" aria-labelledby="local">
        <div>
          <SectionHead tag="Paying in local money" id="local" className="max-w-[13ch]">The buyer pays in rupees</SectionHead>
          <p className="lead mt-5 max-w-[42ch] text-ink-2">
            A buyer holds rupee tokens but owes USDC. One contract swaps exactly what is owed on Soroswap and pays the register in the
            same transaction, and gives back what the swap did not use. If the swap would cost more than the buyer signed for, nothing moves.
          </p>
          <p className="mt-6 max-w-[48ch] text-[0.95rem] text-ink-2"><span className="mono text-red">MOCK</span> The rupee token, {lp.local_token.code}, is one we issue on testnet. It is not a rupee, not backed and not redeemable. We seeded its pool at the register&rsquo;s own rate.</p>
          <p className="mt-6 text-[0.95rem] text-ink-2">local-pay <a className="link mono" href={explorer(lp.contracts.local_pay)}>{lp.contracts.local_pay.slice(0, 10)}</a></p>
        </div>
        <div>
          <p className="tag">One payment of {lp.invoice.owed_usdc} USDC</p>
          <dl className="mt-4 border-t-2 border-ink">
            {[
              ['Buyer spent', `${Number(lp.payment.spent_local).toFixed(2)} ${lp.local_token.code}`],
              ['Given back', `${Number(lp.payment.returned_to_payer_local).toFixed(2)} ${lp.local_token.code}, unused`],
              ['Owner received', `${lp.payment.owner_received_usdc} USDC, same transaction`],
              ['Cost of the swap', `${lp.payment.paid_above_pool_rate_pct}% above the pool's rate`],
            ].map(([k, val]) => (
              <div key={k} className="grid grid-cols-[8rem_1fr] items-baseline gap-6 border-b border-rule py-4"><dt className="text-ink-2">{k}</dt><dd className="figure text-[1.1rem]">{val}</dd></div>
            ))}
          </dl>
          <p className="mt-4 text-[0.95rem] text-ink-2">Most of that cost is the small pool we seeded. {lp.refusals.length === 2 ? "Two" : lp.refusals.length} refused payments moved {lp.refusals_moved_money} tokens.</p>
        </div>
      </Reveal>
      <div className="wrap"><Steps steps={lp.steps} /></div>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="cost">
        <SectionHead tag="Cost on testnet" id="cost" className="max-w-[16ch]">What each call cost</SectionHead>
        <div className="sheet scrolls mt-10 overflow-x-auto" tabIndex={0} role="region" aria-label="Cost of each call">
          <table className="w-full min-w-md text-left">
            <thead><tr>{['Call', 'Instructions', 'Fee'].map((h) => <th key={h} scope="col" className="head border-b border-rule px-4 py-3">{h}</th>)}</tr></thead>
            <tbody className="rows">
              {Object.entries(nv.costs).map(([call, c]) => (
                <tr key={call}><th scope="row" className="mono px-4 py-3 font-normal">{call}</th><td className="figure px-4 py-3">{count(c.instructions)}</td><td className="figure px-4 py-3">{c.fee_xlm < 1 ? c.fee_xlm.toFixed(4) : c.fee_xlm.toFixed(2)} XLM</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="mt-8 grid max-w-[70ch] gap-3 text-ink-2">
          {nv.caveats.map((c) => <li key={c} className="border-l-2 border-rule pl-4">{c}</li>)}
        </ul>
        <p className="mt-8 flex flex-wrap gap-x-8 gap-y-2">
          <a className="link" href="https://github.com/Prashant-thakur77/pledge/blob/main/docs/notes-and-vault.md">How the notes and the vault work</a>
          <a className="link" href="https://github.com/Prashant-thakur77/pledge/blob/main/docs/soroswap.md">Trading notes and paying in local money</a>
          <Link className="link" href="/build">Build your own on the register</Link>
        </p>
        <p className="mt-4 text-ink-2">Repeat it: <code className="mono text-ink">node eval/notes_vault_check.ts testnet</code> and <code className="mono text-ink">node eval/soroswap_check.ts testnet</code></p>
      </Reveal>
    </>
  );
}
