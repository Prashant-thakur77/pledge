'use client';
// The index knows that an invoice is on offer. For whom, and until when, only the contract says.
import { fromHex } from '@pledge/sdk';
import { useEffect, useRef, useState } from 'react';
import type { Row } from './records';
import type { Session } from './session';

/**
 * The first `most` of these invoices that `me` may take, or that anyone may if nobody is named here. `rows` stays undefined until the
 * contract has answered for one of them. `named` holds the offers made to `me` alone. `closed` counts those that were for somebody else,
 * or too old.
 */
export function useOpenOffers(s: Session, rows: Row[] | undefined, most: number, me?: string) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [named, setNamed] = useState<ReadonlySet<string>>(new Set());
  const asked = useRef(new Set<string>());
  const maybe = rows?.filter((r) => open[r.key] !== false);
  const next = maybe?.slice(0, most) ?? [];
  const unknown = next
    .filter((r) => open[r.key] === undefined)
    .map((r) => r.key)
    .join();
  useEffect(() => {
    for (const key of unknown.split(',').filter((k) => k && !asked.current.has(k))) {
      asked.current.add(key);
      s.registry
        .offer({ key: fromHex(key) })
        .then(
          ({ result: ask }) => {
            if (me && ask?.financier === me) setNamed((all) => new Set(all).add(key));
            // Another server may have an offer that this one has not seen yet. If there is none, the contract says so to whoever takes it.
            return !ask || ((!ask.financier || ask.financier === me) && Number(ask.expires) * 1000 > Date.now());
          },
          () => true,
        )
        .then((yes) => setOpen((all) => ({ ...all, [key]: yes })));
    }
  }, [s, unknown, me]);
  const known = next.filter((r) => open[r.key]);
  return {
    rows: rows && (known.length || !unknown) ? known : undefined,
    named,
    /** The contract has not answered for all of the next ones yet. */
    asking: unknown !== '',
    more: maybe && !unknown ? maybe.length - next.length : 0,
    closed: rows?.filter((r) => open[r.key] === false).length ?? 0,
  };
}
