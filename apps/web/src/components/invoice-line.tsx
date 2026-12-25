'use client';
import { Status } from '@pledge/sdk';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { COUNTRIES, amount, atMost, day, money, short } from '@/lib/format';
import { isHidden } from '@/lib/private';
import type { Row } from '@/lib/records';
import { byBank, useSession } from '@/lib/session';
import { LevelChip, Mock, StatusChip } from './ui';

/** One invoice in a ledger sheet. */
export function InvoiceLine({ row: r, named, children }: { row: Row; named?: boolean; children?: ReactNode }) {
  const { session } = useSession();
  const held = r.status === Status.Pledged || r.status === Status.PartiallyPaid;
  const late = held && !!r.due && r.due * 1000 < Date.now();
  const bank = !!session && byBank(session.config, r);
  const symbol = r.token === session?.config.tokens.EURC ? 'EURC' : 'USDC';
  return (
    <article
      className={`px-5 py-4 ${held ? 'bg-taken-wash/60' : ''} ${named ? 'outline-2 -outline-offset-2 outline-ink' : ''}`}
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <h3 className="figure min-w-36 text-xl">{money(r.face, r.currency)}</h3>
        <StatusChip status={r.status} animate={held} />
        {late && <span className="chip border-red/30 bg-red-wash text-red">Overdue</span>}
        <LevelChip level={r.level} test={r.test_key === 1} />
        {r.test_key === 1 && <Mock>TEST key</Mock>}
        {isHidden(r.buyer_ref) && (
          <span
            className="chip border-ink/25 bg-sheet"
            title="The seller hid the buyer, or the buyer is abroad. The record page can check a name you were given."
          >
            Buyer not named
          </span>
        )}
        <Link className="link ml-auto" href={`/explorer?key=${r.key}`}>
          <span className="mono">{short(r.key, 8)}</span>
          <span className="sr-only">, open the record</span>
        </Link>
      </div>
      <p className="mt-1.5 text-[0.95rem] text-ink-2">
        {COUNTRIES[r.jurisdiction]}. {r.due ? `${late ? 'Was due' : 'Due'} ${day(r.due)}.` : 'No due date stated.'}
        {r.owner &&
          ` Advance ${atMost(r.advance)} ${symbol}${bank ? ', which the register did not see paid' : ''}. Owed ${amount(r.owed)}, paid ${amount(r.paid)}.`}
      </p>
      {children && <div className="mt-3">{children}</div>}
    </article>
  );
}
