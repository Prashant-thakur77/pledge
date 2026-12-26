import { type IndiaInvoice, toHex } from '@pledge/sdk';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Seal } from '@/components/seal';
import { LevelChip, Struck } from '@/components/ui';
import { money, short } from '@/lib/format';
import type { Hidden } from './hiding';

const lineOf = (name: string, value: ReactNode) => (
  <>
    <dt className="text-ink-2">{name}</dt>
    <dd className="min-w-0 wrap-anywhere">{value}</dd>
  </>
);

/** Beside the steps: what the invoice says, and what the ledger keeps of it. */
export function Slip({ invoice, record }: { invoice?: IndiaInvoice; record?: Hidden }) {
  return (
    <aside aria-labelledby="paper" className="sheet lg:sticky lg:top-32">
      <div className="flex items-start justify-between gap-4 px-5 pt-5">
        <div>
          <h2 id="paper" className="tag text-[0.72rem]! leading-normal!">
            On your invoice
          </h2>
          <p className="figure mt-3 text-[2rem] leading-none font-semibold [font-stretch:110%]">
            {invoice ? money(invoice.face, 'INR') : <span className="text-ink-2">Nothing yet</span>}
          </p>
        </div>
        {invoice ? (
          <Seal id={toHex(invoice.key)} size={92} />
        ) : (
          <div className="size-[92px] rounded-full border border-dashed border-ink/40" aria-hidden="true" />
        )}
      </div>
      <dl className="mt-4 grid grid-cols-[6.5rem_1fr] gap-y-2 px-5 text-[0.95rem]">
        {lineOf('Customer', invoice ? <span className="mono">{invoice.buyerGstin}</span> : '…')}
        {lineOf('Seller', invoice ? <span className="mono">{invoice.sellerGstin}</span> : '…')}
        {lineOf('Number', invoice ? <span className="mono">{invoice.documentNumber}</span> : '…')}
        {lineOf('Reference', invoice ? <span className="mono">{short(invoice.irn, 12)}</span> : '…')}
      </dl>
      <div className="perf-x mt-5" aria-hidden="true" />
      <div className="px-5 pt-4 pb-5">
        <h2 className="tag text-[0.72rem]! leading-normal!">On the public ledger</h2>
        <div className="mt-3 text-[0.95rem]" aria-live="polite">
          {!record && <p className="text-ink-2">Nothing yet</p>}
          {record && (
            <dl className="grid grid-cols-[6.5rem_1fr] gap-y-2">
              {lineOf('Customer', <Struck />)}
              {lineOf('Seller', 'Your account, and a salted hash')}
              {lineOf('Number', <Struck />)}
              {lineOf('Reference', <Struck />)}
              {lineOf('Amount', <span className="figure">{money(invoice!.face, 'INR')}</span>)}
              {lineOf('Proof', <LevelChip level={3} test />)}
              {lineOf(
                'Key',
                <Link className="link mono" href={`/explorer?key=${record.key}`} target="_blank">
                  {record.key.slice(0, 12)}…
                </Link>,
              )}
            </dl>
          )}
        </div>
      </div>
    </aside>
  );
}
