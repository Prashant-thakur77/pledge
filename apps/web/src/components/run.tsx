import type { ReactNode } from 'react';
import { TxLink } from './audit';
import { financier } from '@/lib/format';

/** A closed section that says on its own line what it holds. */
export function Fold({
  title,
  children,
  className = 'mt-6',
}: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <details className={`fold ${className}`}>
      <summary>{title}</summary>
      {children}
    </details>
  );
}

export interface Step {
  step: string;
  outcome: string;
  hash?: string;
}

/** The scripts write an accepted step in capitals, and a refusal as the name of the contract's error. */
export const isRefused = (outcome: string) =>
  outcome.startsWith('REFUSED') || (/[a-z]/.test(outcome) && !outcome.startsWith('PAID'));

export function Outcome({ value }: { value: string }) {
  if (value.startsWith('REFUSED')) return <span className="font-medium text-red">Refused{value.slice(7)}</span>;
  if (isRefused(value))
    return (
      <span className="text-red">
        <span className="font-medium">Refused</span> <span className="mono text-[0.8rem]">{value}</span>
      </span>
    );
  // The register calls it a pledge; everywhere else on this site the word is "financed".
  const word =
    value === 'PLEDGED'
      ? 'Financed'
      : value === 'PAID OVER x402'
        ? 'Paid over x402'
        : value[0] + value.slice(1).toLowerCase();
  return <span>{word}</span>;
}

/** A recorded run, step by step. Closed at first, because its summary is on the page already. */
export function Run({
  name,
  steps,
  open = false,
  className,
}: {
  name: string;
  steps: readonly Step[];
  open?: boolean;
  className?: string;
}) {
  const refused = steps.filter((s) => isRefused(s.outcome)).length;
  const list = (
    <ol className="sheet rows mt-4">
      {steps.map((s, i) => (
        <li key={i} className="grid gap-x-8 gap-y-1 px-5 py-4 md:grid-cols-[1fr_13rem_9rem] md:items-baseline">
          <span className="wrap-anywhere">{financier(s.step)}</span>
          <Outcome value={s.outcome} />
          {s.hash ? (
            <span>
              <TxLink hash={s.hash} refused={isRefused(s.outcome)} />
            </span>
          ) : (
            <span className="text-[0.85rem] text-ink-2">
              {isRefused(s.outcome) ? 'refused in simulation, not sent' : 'no transaction recorded'}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
  if (open) return list;
  return (
    <Fold
      className={className}
      title={
        <>
          {name}: {steps.length} steps{refused > 0 && `, ${refused} refused`}
        </>
      }
    >
      {list}
    </Fold>
  );
}
