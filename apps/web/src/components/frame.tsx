'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Id, Lock } from './ui';
import { useSession } from '@/lib/session';

const DESKS = [['/seller', 'Seller'], ['/factor', 'Financier'], ['/buyer', 'Buyer'], ['/explorer', 'Explorer'], ['/evidence', 'Evidence']] as const;

export function Header() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-20 border-b border-rule bg-paper/95 backdrop-blur-sm">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-30 focus:bg-ink focus:px-4 focus:py-3 focus:text-white">Skip to content</a>
      <div className="wrap flex min-h-16 flex-wrap items-center justify-between gap-x-6">
        <Link href="/" className="flex min-h-11 items-center gap-2 text-lg font-bold tracking-tight [font-stretch:118%]" onClick={() => setOpen(false)}>
          <Lock className="size-5" />PLEDGE
        </Link>
        <button type="button" className="btn btn-line btn-small md:hidden" aria-expanded={open} aria-controls="menu" onClick={() => setOpen(!open)}>Menu</button>
        <nav id="menu" aria-label="Main" className={`${open ? 'flex' : 'hidden'} basis-full flex-col pb-3 md:flex md:basis-auto md:flex-row md:gap-1 md:pb-0`}>
          {DESKS.map(([href, name]) => (
            <Link key={href} href={href} aria-current={path === href ? 'page' : undefined} onClick={() => setOpen(false)}
              className="flex min-h-11 items-center px-3 font-medium underline-offset-8 hover:underline aria-[current=page]:underline aria-[current=page]:decoration-2">
              {name}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}

export function Footer() {
  const { session, error } = useSession();
  return (
    <footer className="on-night mt-24 bg-night py-12 text-white">
      <div className="wrap grid gap-8 md:grid-cols-[2fr_1fr_1fr]">
        <div className="max-w-[46ch] text-[0.95rem] text-white/80">
          <p className="text-white">Testnet only. No real money moves here.</p>
          <p className="mt-2">Invoices you make here are synthetic and signed with a TEST key. The <Link className="link" href="/evidence#mock">evidence page</Link> lists everything that is simulated.</p>
          {error && <p className="mt-3 text-white">{error}</p>}
        </div>
        <ul className="grid content-start gap-2">
          <li><a className="link" href="https://github.com/Prashant-thakur77/pledge">Source code</a></li>
          <li><Link className="link" href="/evidence">Evidence</Link></li>
          <li><Link className="link" href="/withdraw">Withdraw to a bank (test anchor)</Link></li>
        </ul>
        <div className="text-[0.95rem]">
          <p className="text-white/80">Registry contract</p>
          {session ? <Id value={session.config.registry} kind="contract" n={10} /> : '…'}
        </div>
      </div>
    </footer>
  );
}
