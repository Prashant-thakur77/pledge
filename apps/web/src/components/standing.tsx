'use client';
import Link from 'next/link';
import { Id } from '@/components/ui';
import { amount, moment } from '@/lib/format';
import { useApi } from '@/lib/records';
import { useSession } from '@/lib/session';

/** As the passport contract keeps it. Counts are invoices. */
export interface History {
  financed: number; paid_by_due: number; paid_late: number; paid_time_unknown: number; overdue: number;
  disputed: number; closed_elsewhere: number; test_keys: number; first: string; last: string;
}
export interface Standing {
  passport: string;
  cover: string | null;
  buyer: History | null;
  seller: History | null;
  seen: { counted: boolean; overdue: boolean; disputed: boolean; done: boolean } | null;
  /** `state` is 0 while open, 1 once claimed, 2 once ended. */
  held: { holder: string; covered: string; premium: string; rate_bps: number; state: number; paid_out: string } | null;
  quote: { covered: string; premium: string; rate_bps: number } | null;
  /** The service's last reading of this invoice; status -1 before the first. */
  kept: { status: number; at: string | null; tx: string | null } | null;
}

const ROWS: [keyof History, string][] = [
  ['financed', 'Financed'], ['paid_by_due', 'Paid by the date'], ['overdue', 'Seen overdue'], ['paid_late', 'Paid late'],
  ['disputed', 'Disputed'], ['paid_time_unknown', 'Paid, time unknown'], ['closed_elsewhere', 'Closed another way'],
];
const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}%`;

/** The buyer's and the seller's payment record, read from the passport contract, and what cover on this invoice costs. */
export function PaymentRecord({ id, token }: { id: string; token: string | null }) {
  const { session } = useSession();
  // Networks without a passport, such as a local one, have nothing to show.
  const { data } = useApi<Standing>(session?.config.passport ? `/api/records/${id}/standing` : undefined, 30);
  if (!data?.buyer || !data.seller) return null;
  const { buyer, seller, kept, held } = data;
  // The pool insures USDC invoices only.
  const quote = token && token === session?.config.tokens.USDC ? data.quote : null;
  const symbol = 'USDC';
  return (
    <section className="mt-12" aria-labelledby="payment-record">
      <h3 id="payment-record" className="text-[1.4rem]">Payment record</h3>
      <p className="mt-2 max-w-[60ch] text-ink-2">
        What the passport contract has seen of this buyer and this seller on every financed invoice. Anyone can ask it to read an invoice;
        this service does so after each change and once an invoice passes its due date.
      </p>
      <div className="sheet scrolls mt-5 max-w-2xl overflow-x-auto" tabIndex={0} role="region" aria-label="Payment record of the buyer and the seller">
        <table className="w-full text-left">
          <thead><tr>{['', 'This buyer', 'This seller'].map((h) => <th key={h} scope="col" className="head border-b border-rule px-4 py-3">{h}</th>)}</tr></thead>
          <tbody className="rows">
            {ROWS.map(([k, label]) => (
              <tr key={k}><th scope="row" className="px-4 py-2.5 font-normal">{label}</th><td className="figure px-4 py-2.5">{buyer[k]}</td><td className="figure px-4 py-2.5">{seller[k]}</td></tr>
            ))}
            <tr><th scope="row" className="px-4 py-2.5 font-normal text-ink-2">Of these, signed with a TEST key</th><td className="figure px-4 py-2.5 text-ink-2">{buyer.test_keys}</td><td className="figure px-4 py-2.5 text-ink-2">{seller.test_keys}</td></tr>
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[0.95rem] text-ink-2">
        {kept?.at && kept.tx
          ? <>Last read {moment(kept.at)}, in <Id value={kept.tx} kind="tx" />.</>
          : kept ? 'Not read yet. The service reads new invoices every ten minutes, a few at a time.' : 'This service does not read this invoice; anyone may ask the passport to.'}
        {' '}Passport <Id value={data.passport} kind="contract" />.
      </p>
      {(held || quote) && (
        <dl className="mt-6 border-t-2 border-ink">
          {held && <div className="grid grid-cols-[8rem_1fr] items-baseline gap-6 border-b border-rule py-3"><dt className="text-ink-2">{['Covered', 'Claimed', 'Cover ended'][held.state]}</dt><dd>
            {held.state === 1
              ? <>The pool paid {amount(held.paid_out)} {symbol} to <Id value={held.holder} kind={held.holder.startsWith('C') ? 'contract' : 'account'} /> and took the invoice over.</>
              : <>Up to {amount(held.covered)} {symbol}, bought for {amount(held.premium)} {symbol} ({pct(held.rate_bps)}) by <Id value={held.holder} kind={held.holder.startsWith('C') ? 'contract' : 'account'} />{held.state === 2 ? '. The invoice was paid or closed, or changed hands.' : '.'}</>}
          </dd></div>}
          {!held && quote && <div className="grid grid-cols-[8rem_1fr] items-baseline gap-6 border-b border-rule py-3"><dt className="text-ink-2">Cover now</dt><dd>Up to {amount(quote.covered)} {symbol} for {amount(quote.premium)} {symbol}, a rate of {pct(quote.rate_bps)} set by this buyer&rsquo;s record. <Link className="link" href="/market#cover">How cover works</Link></dd></div>}
        </dl>
      )}
    </section>
  );
}
