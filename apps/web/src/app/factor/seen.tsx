'use client';
// What the payment passport has seen of an invoice's buyer, in one line. Read from the contract itself.
import { nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { useCallback, useState } from 'react';
import type { History } from '@/components/standing';
import { bytes32, read } from '@/lib/market';
import { isHidden } from '@/lib/private';
import type { Session } from '@/lib/session';
import { useUntilAnswered } from '@/lib/until';

type Seen = Pick<History, 'financed' | 'paid_by_due' | 'overdue' | 'late_now' | 'disputed'>;

export function BuyerSeen({ s, buyer }: { s: Session; buyer: string | null }) {
  const { passport } = s.config;
  const known = buyer && !isHidden(buyer) ? buyer : undefined;
  const [seen, setSeen] = useState<Seen>();
  const silent = useUntilAnswered(
    useCallback(async () => {
      if (!passport || !known) return;
      const buyer = xdr.ScVal.scvVec([nativeToScVal('Buyer', { type: 'symbol' }), bytes32(known)]);
      setSeen(await read<Seen>(s, passport, 'history', [buyer]));
    }, [s, passport, known]),
  );
  if (!passport) return null;
  if (!known) return <>Nobody can look up its buyer, who has no payment record here.</>;
  if (!seen) return silent ? <>Its buyer’s payment record could not be read yet.</> : <>Its buyer: …</>;
  if (!seen.financed) return <>Its buyer has no payment record here yet.</>;
  return (
    <>
      Its buyer: <strong>{seen.financed}</strong> {seen.financed === 1 ? 'invoice' : 'invoices'} financed here,{' '}
      <strong>{seen.paid_by_due}</strong> paid by the due date,{' '}
      <strong className={seen.overdue ? 'text-red' : ''}>{seen.overdue}</strong> seen overdue
      {seen.late_now > 0 && (
        <>
          , <strong className="text-red">{seen.late_now}</strong> of these still unpaid
        </>
      )}
      {seen.disputed > 0 && (
        <>
          , <strong>{seen.disputed}</strong> disputed
        </>
      )}
      .
    </>
  );
}
