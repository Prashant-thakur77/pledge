import type { IndiaInvoice } from '@pledge/sdk';
import { Status, toHex } from '@pledge/sdk';
import Link from 'next/link';
import { Seal } from '@/components/seal';
import { LevelChip, StatusChip } from '@/components/ui';
import type { InvoiceRecord } from '@/lib/contract';
import { amount, money } from '@/lib/format';
import type { Balances } from './trial';

/** The three of the trial and what each of them has. */
export const whoHasWhat = (balances: Balances): [string, string][] =>
  (
    [
      ['Seller', balances.seller],
      ['Financier A', balances.factor],
      ['Buyer', balances.buyer],
    ] as const
  ).map(([who, n]) => [who, n === undefined ? '…' : `${amount(n)} USDC`]);

/** Beside the steps: the record as the contract has it, and who has the money. */
export function Slip({
  paper,
  record,
  balances,
}: {
  paper?: IndiaInvoice;
  record?: InvoiceRecord;
  balances: Balances;
}) {
  const key = record ? toHex(new Uint8Array(record.key)) : undefined;
  return (
    <aside aria-labelledby="slip" className="sheet lg:sticky lg:top-32">
      <div className="flex items-start justify-between gap-4 px-5 pt-5">
        <div>
          <h2 id="slip" className="tag text-[0.72rem]! leading-normal!">
            The record in the register
          </h2>
          <p className="figure mt-3 text-[2rem] leading-none font-semibold [font-stretch:110%]">
            {record ? (
              money(record.face, record.currency)
            ) : paper ? (
              money(paper.face, 'INR')
            ) : (
              <span className="text-ink-2">Nothing yet</span>
            )}
          </p>
          {paper && !record && <p className="mt-2 text-[0.9rem] text-ink-2">Signed, and not in the register yet.</p>}
        </div>
        {key || paper ? (
          <Seal id={key ?? toHex(paper!.key)} size={92} />
        ) : (
          <div className="size-[92px] rounded-full border border-dashed border-ink/40" aria-hidden="true" />
        )}
      </div>
      <dl className="mt-4 grid grid-cols-[6.5rem_1fr] gap-y-2 px-5 text-[0.95rem]" aria-live="polite">
        <dt className="text-ink-2">Status</dt>
        <dd>
          {record ? (
            <StatusChip key={record.status} status={record.status} animate={record.status === Status.Pledged} />
          ) : (
            'Not registered'
          )}
        </dd>
        <dt className="text-ink-2">Proof</dt>
        <dd>{record ? <LevelChip level={record.level} test={record.test_key} /> : 'None'}</dd>
        <dt className="text-ink-2">Owner</dt>
        <dd>{record?.owner ? 'Financier A' : 'Nobody'}</dd>
        <dt className="text-ink-2">Owed</dt>
        <dd className="figure">{record?.owner ? `${amount(record.owed - record.paid)} USDC` : '0.00 USDC'}</dd>
        <dt className="text-ink-2">Key</dt>
        <dd>
          {key ? (
            <Link className="link mono" href={`/explorer?key=${key}`} target="_blank">
              {key.slice(0, 12)}…
            </Link>
          ) : (
            '…'
          )}
        </dd>
      </dl>
      <div className="perf-x mt-5" aria-hidden="true" />
      <div className="px-5 pt-4 pb-5">
        <h2 className="tag text-[0.72rem]! leading-normal!">Who has the money</h2>
        <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-1.5" aria-live="polite">
          {whoHasWhat(balances).map(([who, has]) => (
            <div key={who} className="contents">
              <dt>{who}</dt>
              <dd className="figure text-right font-semibold">{has}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-[0.9rem] text-ink-2">
          Test USDC from a demo treasury. The network fees are paid for you.
        </p>
      </div>
    </aside>
  );
}
