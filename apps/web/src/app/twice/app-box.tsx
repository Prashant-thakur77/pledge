// One lending app of the comparison: its money, its list, what the register says, and what it answered.
import type { ReactNode } from 'react';
import { Id, RefusalProof, Verdict } from '@/components/ui';
import { amount } from '@/lib/format';
import { NAMES, type Sale, type Spot, usdc } from './table';

export function AppBox({
  spot,
  contract,
  money,
  sale,
  taken,
  recordedRefusal,
  children,
}: {
  spot: Spot;
  contract: string;
  /** What it has. Undefined until the network has said. */
  money?: bigint;
  sale?: Sale;
  /** Whether App A has taken this round's invoice in the register. */
  taken: boolean;
  recordedRefusal?: string;
  children?: ReactNode;
}) {
  const name = NAMES[Number(spot.slice(-1)) as 0 | 1];
  const shared = spot.startsWith('shared');
  const bad = spot === 'alone-1';
  return (
    <div
      className="flex flex-col border border-rule bg-paper px-4 pt-4 pb-5"
      role="group"
      aria-label={`${name}, ${shared ? 'with' : 'without'} the register`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3>{name}</h3>
        <span className="text-[0.85rem]">
          <Id value={contract} kind="address" n={4} />
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-[6.2rem_1fr] gap-y-1 text-[0.95rem]">
        <dt className="text-ink-2">Its money</dt>
        <dd className="figure">{money === undefined ? '…' : `${amount(money)} USDC`}</dd>
        <dt className="text-ink-2">Its own list</dt>
        <dd>{sale?.paid !== undefined ? 'Has this invoice' : 'Not on it'}</dd>
        {shared && (
          <>
            <dt className="text-ink-2">The register</dt>
            <dd>{taken ? 'App A has it' : 'Nobody has it'}</dd>
          </>
        )}
      </dl>
      <div className="mt-4 grow" aria-live="polite">
        {sale?.paid !== undefined && (
          <p className={bad ? 'stamp' : ''}>
            <Verdict ok={!bad}>{bad ? 'Paid you again' : 'Paid you'}</Verdict>
            <span className="mt-1.5 block">
              <strong className="figure">{usdc(sale.paid)} USDC</strong>
              {sale.hash && (
                <>
                  , <Id value={sale.hash} kind="tx" n={4} />
                </>
              )}
            </span>
          </p>
        )}
        {sale?.refusal && (
          <div className="stamp">
            <Verdict ok={false}>Refused</Verdict>
            <p className="mt-1.5 font-medium text-red">{sale.refusal.message}</p>
            <p className="mt-1 text-[0.92rem] text-ink-2">
              Its payment belongs to the same transaction, so its money stays.{' '}
              <RefusalProof of={sale.refusal} recorded={recordedRefusal} />
            </p>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
