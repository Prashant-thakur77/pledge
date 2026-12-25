// The seller's side of the comparison: the invoice in hand, and what each app has paid for it.
import type { IndiaInvoice } from '@pledge/sdk';
import { toHex } from '@pledge/sdk';
import { Seal } from '@/components/seal';
import { amount, money } from '@/lib/format';
import { NAMES, type Sale, type Spot, usdc } from './table';

export function Purse({
  invoice,
  sales,
  lost,
}: {
  invoice?: IndiaInvoice;
  sales: Partial<Record<Spot, Sale>>;
  /** What App B of round one has paid in all games. Undefined until the network has said. */
  lost?: { deals: number; advanced: bigint };
}) {
  return (
    <aside aria-labelledby="purse" className="sheet lg:sticky lg:top-32">
      <div className="flex items-start justify-between gap-4 px-5 pt-5">
        <div>
          <h2 id="purse" className="tag text-[0.72rem]! leading-normal!">
            Your invoice
          </h2>
          <p className="figure mt-3 text-[2rem] leading-none font-semibold [font-stretch:110%]">
            {invoice ? money(invoice.face, 'INR') : <span className="text-ink-2">Nothing yet</span>}
          </p>
          {invoice && <p className="mt-2 text-[0.9rem] text-ink-2">Number {invoice.documentNumber}</p>}
        </div>
        {invoice ? (
          <Seal id={toHex(invoice.key)} size={92} />
        ) : (
          <div className="size-[92px] rounded-full border border-dashed border-ink/40" aria-hidden="true" />
        )}
      </div>
      <div className="perf-x mt-5" aria-hidden="true" />
      <div className="px-5 pt-4 pb-5">
        <h2 className="tag text-[0.72rem]! leading-normal!">What you were paid</h2>
        <table className="mt-3 w-full text-left text-[0.95rem]" aria-live="polite">
          <thead className="text-ink-2">
            <tr>
              <th scope="col" className="pb-1.5 font-normal">
                USDC
              </th>
              {NAMES.map((n) => (
                <th key={n} scope="col" className="pb-1.5 text-right font-normal">
                  {n}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(['alone', 'shared'] as const).map((round, r) => (
              <tr key={round} className="border-t border-rule">
                <th scope="row" className="py-1.5 font-normal">
                  Round {r ? 'two' : 'one'}
                </th>
                {([0, 1] as const).map((i) => {
                  const sale = sales[`${round}-${i}`];
                  return (
                    <td
                      key={i}
                      className={`figure py-1.5 text-right font-semibold ${sale?.paid !== undefined && i === 1 ? 'text-red' : ''}`}
                    >
                      {sale?.paid !== undefined ? (
                        usdc(sale.paid)
                      ) : sale?.refusal ? (
                        'Refused'
                      ) : (
                        <span className="font-normal text-ink-2">Not yet</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-[0.9rem] text-ink-2">Test USDC. The network fees are paid for you.</p>
        {lost?.deals !== 0 && (
          <p className="mt-3 border-t border-rule pt-3 text-[0.9rem] text-ink-2">
            So far App B of round one has paid <span className="figure">{lost ? amount(lost.advanced) : '…'}</span> test
            USDC for <span className="figure">{lost?.deals ?? '…'}</span>{' '}
            {lost?.deals === 1 ? 'invoice that App A had' : 'invoices that App A had'} already bought. Our own tests are
            in that count.
          </p>
        )}
      </div>
    </aside>
  );
}
