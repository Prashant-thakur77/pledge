'use client';
import Link from 'next/link';
import { Status, explorerLink } from '@pledge/sdk';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { LEVELS, STATUSES, atMost, parseAmount, short } from '@/lib/format';
import type { Refusal } from '@/lib/play';
import { LISTED, isHeld, isOld } from '@/lib/records';
import { explain, isAddress, refusedBy, useSession } from '@/lib/session';

export function Lock({ open = false, className = 'size-4' }: { open?: boolean; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      aria-hidden="true"
    >
      <path
        className={open ? '' : 'shackle'}
        d={open ? 'M7 10V6.5a5 5 0 0 1 9.6-2' : 'M7 11V7a5 5 0 0 1 10 0v4'}
        strokeLinecap="round"
      />
      <rect x="4.5" y="11" width="15" height="10" fill="currentColor" stroke="none" />
    </svg>
  );
}

const Tick = () => (
  <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
    <path d="m3 8.5 3.2 3.2L13 4.8" />
  </svg>
);
const Cross = () => (
  <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
    <path d="m4 4 8 8m0-8-8 8" />
  </svg>
);

export function Verdict({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <span className={`chip ${ok ? 'border-ok/30 bg-ok-wash text-ok' : 'border-red/30 bg-red-wash text-red'}`}>
      {ok ? <Tick /> : <Cross />}
      {children}
    </span>
  );
}

/** A TEST signature passes the same check, but no government made it. `name` is for an invoice that the contract has not checked yet. */
export function LevelChip({ level, test = false, name }: { level: number; test?: boolean; name?: string }) {
  return (
    <span
      className={`chip ${level >= 2 ? 'border-ok/30 bg-ok-wash text-ok' : 'border-ink/25 bg-sheet'}`}
      title={test ? 'The contract checked the signature. It was made with a TEST key.' : LEVELS[level]?.plain}
    >
      <span aria-hidden="true" className="flex gap-px">
        {[1, 2, 3].map((n) => (
          <i key={n} className={`block h-3 w-1 ${n <= level ? 'bg-current' : 'bg-rule'}`} />
        ))}
      </span>
      L{level} {name ?? (test ? 'Signature checked' : LEVELS[level]?.name)}
    </span>
  );
}

export function StatusChip({ status, animate = false }: { status: number; animate?: boolean }) {
  const held = isHeld({ status });
  const look = held
    ? 'border-taken bg-taken-wash text-taken-ink'
    : status === Status.Paid
      ? 'border-ink bg-ink text-paper'
      : status === Status.Disputed || status === Status.Cancelled
        ? 'border-red/30 bg-red-wash text-red'
        : 'border-ink/25 bg-sheet';
  return (
    <span className={`chip ${look} ${animate ? 'stamp' : ''}`}>
      {held && <Lock className="size-3" />}
      {STATUSES[status]}
    </span>
  );
}

/** A long identifier: shortened on screen, complete when copied or read out. With a `kind` it links to the block explorer. Without one, pressing it copies the value. */
export function Id({ value, kind, n = 6 }: { value: string; kind?: 'tx' | 'address'; n?: number }) {
  const { session } = useSession();
  const [copied, setCopied] = useState(false);
  const text = (
    <span className="mono" title={value}>
      {short(value, n)}
    </span>
  );
  if (kind && session?.config.network === 'testnet') {
    return (
      <a
        className="link"
        href={explorerLink(kind === 'tx' ? 'tx' : value.startsWith('C') ? 'contract' : 'account', value)}
        target="_blank"
        rel="noreferrer"
      >
        {text}
        <span className="sr-only"> (opens the block explorer)</span>
      </a>
    );
  }
  return (
    <button
      type="button"
      className="link"
      onClick={() =>
        navigator.clipboard?.writeText(value).then(
          () => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          },
          () => undefined,
        )
      }
    >
      {text}
      <span className="sr-only">, copy</span>
      {copied && (
        <span role="status" className="ml-1 text-sm text-ok">
          Copied
        </span>
      )}
    </button>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'bad' | 'good'; children: ReactNode }) {
  const look = {
    info: 'border-ink/30 bg-sheet',
    bad: 'border-red bg-red-wash text-red',
    good: 'border-ok bg-ok-wash text-ok',
  }[tone];
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={`border-l-4 px-4 py-3 text-[0.95rem] ${look}`}>
      {children}
    </div>
  );
}

/** Where a visitor's own refusal can be looked up. `recorded` is a link to one that our script put on the ledger. */
export function RefusalProof({ of: { hash, sent, over }, recorded }: { of: Refusal; recorded?: string }) {
  if (hash)
    return (
      <>
        We sent the refused call anyway. It failed on the ledger, where anyone can look it up:{' '}
        <Id value={hash} kind="tx" n={4} />.
      </>
    );
  if (sent)
    return (
      <>
        We sent the refused call anyway. This page could not read its result, so please look it up:{' '}
        <Id value={sent} kind="tx" n={4} />.
      </>
    );
  if (!over)
    return (
      <>
        <span className="mr-2 inline-block align-[-2px]">
          <Spinner />
        </span>
        Sending the refused call anyway, so that it fails on the ledger in public…
      </>
    );
  return (
    <>
      The call was stopped before it was sent, so there is no transaction and no fee.
      {recorded && (
        <>
          {' '}
          A refusal that was forced onto the ledger is{' '}
          <a className="link" href={recorded} target="_blank" rel="noreferrer">
            recorded here
          </a>
          .
        </>
      )}
    </>
  );
}

/** What a finished step did, its transaction, and the page where the invoice goes next. */
export function Done({
  hash,
  next,
  children,
}: {
  hash?: string;
  next?: { href: string; text: string };
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  // The list above it may have just lost a row, which would leave the message off screen.
  // Newer browsers return a promise here, and React would take whatever an effect returns for its clean-up.
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    // The button that was pressed is often gone by now, and the keyboard would start again at the top of the page.
    if (document.activeElement === document.body) box.current?.focus({ preventScroll: true });
  }, [hash]);
  return (
    <div ref={box} tabIndex={-1}>
      <Notice tone="good">
        <span className="text-ink">
          {children}
          {hash && (
            <>
              {' '}
              Transaction <Id value={hash} kind="tx" />.
            </>
          )}
        </span>
        {next && (
          <Link className="link mt-2 flex min-h-9 items-center font-semibold text-ink" href={next.href}>
            {next.text}
          </Link>
        )}
      </Notice>
    </div>
  );
}

/** From the end of a trial page to the invoice's record, in a tab of its own: the finished run lives only in this one. */
export const RecordLink = ({ id }: { id: string }) => (
  <a className="btn" href={`/explorer?key=${id}`} target="_blank" rel="noreferrer">
    See its record<span className="sr-only"> (opens in a new tab)</span>
  </a>
);

/** Fields in a line with their button. Enter in the field presses the first button. */
export const FieldRow = ({ className = '', children }: { className?: string; children: ReactNode }) => (
  <form
    className={`flex flex-wrap items-end gap-3 ${className}`}
    onSubmit={(e) => {
      e.preventDefault();
      e.currentTarget.querySelector('button')?.click();
    }}
  >
    {children}
  </form>
);

const Hint = ({ children }: { children: ReactNode }) => (
  <p role="status" className="basis-full text-[0.95rem] text-red">
    {children}
  </p>
);

/** Why an amount cannot be used. Without it the button beside the field only turns grey. `most` is what the account has. */
export function AmountHint({ text, decimals, most }: { text: string; decimals: 2 | 7; most?: bigint }) {
  if (!text.trim()) return null;
  const units = parseAmount(text, decimals);
  if (units === undefined)
    return (
      <Hint>
        Write an amount above zero like this: 2.50. At most {decimals === 2 ? 'two' : 'seven'} digits after the point.
      </Hint>
    );
  return most !== undefined && units > most ? <Hint>You have {atMost(most)} USDC.</Hint> : null;
}

/** Why an address cannot be used. */
export function AddressHint({ text }: { text: string }) {
  const a = text.trim();
  return a && !isAddress(a) ? (
    <Hint>
      {a.length < 56 ? 'This address is too short. It' : 'This is not a Stellar address. One'} has 56 characters and
      starts with G or C.
    </Hint>
  ) : null;
}

/** Says that a list did not load. An empty box would read as "nothing here". */
export const OLD =
  'The service cannot read its index at the moment. This is what it kept from before, which can be days old. The register itself is asked before any money moves.';

export const Unread = ({ of }: { of: { data?: unknown; error?: string } }) =>
  of.error && !of.data ? (
    <p role="alert" className="px-5 py-6 text-red">
      {of.error}
    </p>
  ) : isOld(of.data) ? (
    <p role="status" className="bg-inset px-5 py-4">
      {OLD}
    </p>
  ) : null;

/** Says that an account has more invoices than its desk lists. */
export const Latest = ({ of: { data } }: { of: { data?: { records: unknown[] } } }) =>
  data && data.records.length >= LISTED ? (
    <p className="px-5 py-4 text-ink-2">These are the latest {LISTED}. The explorer finds any other by its key.</p>
  ) : null;

export const Mock = ({ children = 'MOCK' }: { children?: ReactNode }) => (
  <span className="chip border-dashed border-ink/50 bg-transparent text-ink-2">{children}</span>
);

/** Stands where a value would be if the ledger showed it. */
export const Struck = () => (
  <>
    <span className="struck" aria-hidden="true" />
    <span className="sr-only">Not shown</span>
  </>
);

export const Spinner = () => (
  <svg viewBox="0 0 24 24" className="spin size-4" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
    <path d="M21 12a9 9 0 1 1-6-8.5" />
  </svg>
);

/** Runs one action at a time and keeps what it said. `refused` is true if a contract said no, and not if nobody answered. */
export function useTask() {
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [refused, setRefused] = useState(false);
  const run = async (name: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(name);
    setError(undefined);
    try {
      await work();
    } catch (e) {
      setError(explain(e));
      setRefused(refusedBy(e));
    } finally {
      setBusy(undefined);
    }
  };
  const clear = useCallback(() => setError(undefined), []);
  return { busy, error, refused, run, clear };
}

/** Why the last step did not work. A contract's "no" and a silent network must not read alike. */
export const TaskError = ({ task, className = '' }: { task: ReturnType<typeof useTask>; className?: string }) =>
  task.error ? (
    <p role="alert" className={`text-red ${className}`}>
      {task.refused && 'Refused. '}
      {task.error}
    </p>
  ) : null;

/** Why a step of a trial page failed, and what to do about it. */
export function Failed({ task, restart }: { task: ReturnType<typeof useTask>; restart: () => void }) {
  if (!task.error) return null;
  return (
    <Notice tone="bad">
      {task.error}{' '}
      {/today|tomorrow/.test(task.error) ? (
        <>
          Until then, the{' '}
          <Link className="link" href="/evidence">
            recorded runs
          </Link>{' '}
          show the rest.
        </>
      ) : (
        <>
          You can press the button again, or{' '}
          <button type="button" className="link" onClick={restart}>
            start again from step 1
          </button>
          .
        </>
      )}
    </Notice>
  );
}

/** What a running step says. After a while it says that the wait is long, so that nobody thinks the page has stopped. */
function Busy({ text }: { text: string }) {
  const [late, setLate] = useState<string>();
  useEffect(() => {
    const timer = setTimeout(() => setLate(text), 40_000);
    return () => clearTimeout(timer);
  }, [text]);
  return <>{late === text ? 'Slower than usual, still waiting…' : text}</>;
}

export function TaskButton({
  task,
  name,
  busyText,
  onRun,
  className = 'btn',
  disabled,
  children,
}: {
  task: ReturnType<typeof useTask>;
  name: string;
  busyText: string;
  onRun: () => Promise<void>;
  className?: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const mine = task.busy === name;
  return (
    // A button that is disabled loses the focus. The one that was pressed only looks disabled, and pressing it again does nothing.
    <button
      type="button"
      className={className}
      disabled={!mine && (disabled || task.busy !== undefined)}
      aria-disabled={mine || undefined}
      aria-busy={mine}
      onClick={() => task.run(name, onRun)}
    >
      {mine ? (
        <>
          <Spinner />
          <Busy text={busyText} />
        </>
      ) : (
        children
      )}
    </button>
  );
}

export function PageHead({ title, children }: { title: string; children: ReactNode }) {
  return (
    <header className="wrap pt-14 pb-8 md:pt-20">
      <h1 className="max-w-[10.1em]">{title}</h1>
      <div className="mt-5 max-w-[62ch] text-lg text-ink-2">{children}</div>
    </header>
  );
}
