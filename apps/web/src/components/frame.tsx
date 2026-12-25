'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Id } from './ui';
import { useSession } from '@/lib/session';

/** The mark: a stub that stays in the register, its perforation, and the one slip that leaves. */
export function Mark({ className = 'size-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <rect x="6" y="12" width="20" height="40" fill="none" stroke="currentColor" strokeWidth="4" />
      <g fill="currentColor">
        {[16, 23, 30, 37, 44].map((y) => (
          <circle key={y} cx="31" cy={y} r="1.8" />
        ))}
      </g>
      <path className="logo-slip" d="M36 8h22v40H36z" fill="currentColor" transform="rotate(8 47 28)" />
    </svg>
  );
}

const STORY = [
  ['/', 'Home', 'The whole idea on one page'],
  ['/twice', 'Cheat two lenders', 'One invoice, two lending apps, with and without the register'],
  ['/check', 'Check a pile', 'Many e-invoices at once, in your browser'],
  ['/how', 'How it works', 'The life of one record'],
  ['/hide', 'Hide your customer', 'Register an invoice without showing who has to pay it'],
  ['/build', 'Build', 'Call it from your own contract'],
  ['/evidence', 'Evidence', 'Every transaction, every measurement'],
] as const;
const DESKS = [
  ['/seller', 'Seller', 'Register an invoice and offer it'],
  ['/factor', 'Financier', 'Take an invoice and pay for it'],
  ['/buyer', 'Buyer', 'Confirm a debt and pay the owner'],
] as const;
const MORE = [
  ['/fraud', 'Fraud', 'What it catches, and what it does not'],
  ['/explorer', 'Explorer', 'Look up any invoice'],
  ['/market', 'Who needs it', 'The first lenders, and what is built on the register'],
] as const;

function Group({
  title,
  items,
  here,
  done,
}: {
  title: string;
  items: readonly (readonly [string, string, string])[];
  here: string;
  done: () => void;
}) {
  return (
    <div>
      <p className="tag">{title}</p>
      <ul className="mt-2 grid">
        {items.map(([href, name, what]) => (
          <li key={href}>
            <Link
              href={href}
              onClick={done}
              aria-current={here === href ? 'page' : undefined}
              className="group grid min-h-11 border-b border-rule py-2 aria-[current=page]:font-bold"
            >
              <span className="font-semibold underline-offset-4 group-hover:underline">{name}</span>
              <span className="text-[0.9rem] text-ink-2">{what}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A link to a closed section opens it. */
const reveal = () => {
  const place = document.getElementById(location.hash.slice(1));
  if (place instanceof HTMLDetailsElement) place.open = true;
};

/**
 * A link can name a place that is drawn only when its data is here, or that moves down while what is above it still grows.
 * For the first seconds the page stays with that place, unless the visitor does something.
 */
function useArrival(path: string) {
  useEffect(() => {
    reveal();
    addEventListener('hashchange', reveal);
    return () => removeEventListener('hashchange', reveal);
  }, [path]);
  useEffect(() => {
    const place = location.hash.slice(1);
    if (!/^[\w-]+$/.test(place)) return;
    const over = new AbortController();
    const end = () => over.abort();
    const grows = new ResizeObserver(() => document.getElementById(place)?.scrollIntoView());
    grows.observe(document.body);
    over.signal.addEventListener('abort', () => grows.disconnect());
    for (const sign of ['wheel', 'touchstart', 'pointerdown', 'keydown', 'hashchange'])
      addEventListener(sign, end, { signal: over.signal, passive: true });
    const timer = setTimeout(end, 8_000);
    return () => {
      clearTimeout(timer);
      end();
    };
  }, [path]);
}

export function Header() {
  const path = usePathname();
  const [open, setOpen] = useState<'menu' | 'desks'>();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setOpen(undefined);
  }, [path]);
  useArrival(path);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Back to the button that opened it, or a keyboard would start again from the top of the page.
      if (box.current?.contains(document.activeElement))
        box.current.querySelector<HTMLElement>('[aria-expanded=true]')?.focus();
      setOpen(undefined);
    };
    const click = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(undefined);
    };
    addEventListener('keydown', key);
    addEventListener('click', click);
    return () => {
      removeEventListener('keydown', key);
      removeEventListener('click', click);
    };
  }, [open]);
  const done = () => setOpen(undefined);
  const deskHere = [...DESKS, ...MORE].some(([h]) => h === path);
  return (
    <header className="print:hidden sticky top-0 z-30 border-b border-ink bg-paper/95 backdrop-blur-sm">
      <p className="bg-night py-1 text-center font-mono text-[0.66rem] leading-5 tracking-[0.06em] text-paper uppercase">
        Testnet &middot; no real money
        <span className="hidden sm:inline"> &middot; invoices made here carry TEST keys</span>
      </p>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:z-40 focus:bg-ink focus:px-4 focus:py-3 focus:text-paper"
      >
        Skip to content
      </a>
      <div
        ref={box}
        onBlur={(e) => {
          if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) done();
        }}
        className="wrap flex min-h-16 items-center justify-between gap-x-3 sm:gap-x-6"
      >
        <Link
          href="/"
          className="logo flex min-h-11 items-center gap-2.5 font-display text-[1.45rem] font-bold tracking-[0.07em]"
          onClick={done}
        >
          <Mark />
          PLEDGE
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1">
          <ul className="hidden items-center gap-1 min-[72rem]:flex">
            {STORY.slice(1).map(([href, name]) => (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={path === href ? 'page' : undefined}
                  className="flex min-h-11 items-center px-3 font-medium whitespace-nowrap underline-offset-8 hover:underline aria-[current=page]:underline aria-[current=page]:decoration-2"
                >
                  {name}
                </Link>
              </li>
            ))}
            <li>
              <button
                type="button"
                aria-expanded={open === 'desks'}
                aria-controls="desks"
                onClick={() => setOpen(open === 'desks' ? undefined : 'desks')}
                className={`flex min-h-11 items-center gap-1.5 px-3 font-medium underline-offset-8 hover:underline ${deskHere ? 'underline decoration-2' : ''}`}
              >
                Desks
                <svg
                  viewBox="0 0 10 6"
                  className={`w-2.5 transition-transform ${open === 'desks' ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                >
                  <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" />
                </svg>
              </button>
            </li>
          </ul>
          <Link href="/try" className="btn btn-small ml-2 whitespace-nowrap" onClick={done}>
            Try it
          </Link>
          <button
            type="button"
            className="btn btn-line btn-small ml-2 min-[72rem]:hidden"
            aria-expanded={open === 'menu'}
            aria-controls="menu"
            onClick={() => setOpen(open === 'menu' ? undefined : 'menu')}
          >
            {open === 'menu' ? 'Close' : 'Menu'}
          </button>
        </nav>
        {open === 'desks' && (
          <div
            id="desks"
            style={{ right: 'max(2.5rem, calc((100% - 80rem) / 2))' }}
            className="slip-drop absolute top-full hidden w-[36rem] border border-t-0 border-ink bg-sheet px-6 pt-5 pb-6 shadow-[0_1px_0_var(--color-ink),0_14px_28px_-12px_rgb(33_26_22/0.3)] min-[72rem]:block"
          >
            <div className="grid grid-cols-2 gap-8">
              <Group title="Desks" items={DESKS} here={path} done={done} />
              <Group title="More" items={MORE} here={path} done={done} />
            </div>
          </div>
        )}
        {open === 'menu' && (
          <div
            id="menu"
            className="slip-drop absolute inset-x-0 top-full max-h-[calc(100svh-4rem)] overflow-y-auto border-b border-ink bg-sheet px-5 pt-4 pb-8 min-[72rem]:hidden"
          >
            <Group title="Story" items={STORY} here={path} done={done} />
            <div className="mt-6">
              <Group title="Desks" items={DESKS} here={path} done={done} />
            </div>
            <div className="mt-6">
              <Group title="More" items={MORE} here={path} done={done} />
            </div>
            <Link href="/twice" className="btn mt-7 w-full" onClick={done}>
              Cheat two lenders
            </Link>
            <div className="perf-x mt-8" aria-hidden="true" />
          </div>
        )}
      </div>
    </header>
  );
}

export function Footer() {
  const { session, error } = useSession();
  const col = (title: string, items: readonly (readonly [string, string, ...string[]])[]) => (
    <div>
      <p className="tag">{title}</p>
      <ul className="mt-3 grid gap-1">
        {items.map(([href, name]) => (
          <li key={href}>
            <Link className="inline-flex min-h-9 items-center hover:underline" href={href}>
              {name}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <footer className="print:hidden on-night mt-28 bg-night text-paper">
      <div className="perf-x [--perf:var(--color-paper)]" aria-hidden="true" />
      <div className="wrap pt-16 pb-10">
        <p className="max-w-[30ch] font-display text-[clamp(1.6rem,3.2vw,2.6rem)] leading-[1.15] [font-variation-settings:'opsz'_28]">
          A financier handed an invoice needs one shared place to ask two questions: is it real, and has someone already
          bought it?
        </p>
        <div className="mt-14 grid gap-10 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1.4fr]">
          {col('Story', STORY)}
          {col('Try it', [['/try', 'One invoice, start to finish'], ...DESKS])}
          {col('More', [...MORE, ['https://github.com/Prashant-thakur77/pledge', 'Source code']])}
          <div className="text-[0.95rem] text-[#e4dbcf]">
            <p className="tag">About</p>
            <p className="mt-3 text-paper">Testnet only. No real money moves here.</p>
            <p className="mt-2">
              Invoices you make here are synthetic and signed with a TEST key. The{' '}
              <Link className="link" href="/evidence#mock">
                evidence page
              </Link>{' '}
              lists everything that is simulated.
            </p>
            <p className="mt-2">Each seal is drawn from its record&rsquo;s key.</p>
            {error && <p className="mt-3 text-paper">{error}</p>}
            <p className="mt-4">Register contract</p>
            {session ? <Id value={session.config.registry} kind="contract" n={10} /> : '…'}
          </div>
        </div>
      </div>
    </footer>
  );
}
