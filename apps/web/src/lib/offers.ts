'use client';
// The index knows that an invoice is on offer. For whom, and until when, only the contract says.
import { fromHex } from '@pledge/sdk';
import { useEffect, useRef, useState } from 'react';
import type { Row } from './records';
import type { Session } from './session';

/**
 * The first `most` of these invoices that `me` may take, or that anyone may if nobody is named here. `rows` stays undefined until the
 * contract has answered for one of them. `named` holds the offers made to `me` alone. `closed` counts those that were for somebody else,
 * or too old. `until` says when each of the others ends, in milliseconds: one that ends while the page is open keeps its line.
 */
export function useOpenOffers(s: Session, rows: Row[] | undefined, most: number, me?: string) {
  /** 0 for one that this visitor cannot take, and no end while only the index has said that there is an offer. */
  const [until, setUntil] = useState<Record<string, number>>({});
  const [named, setNamed] = useState<ReadonlySet<string>>(new Set());
  const asked = useRef(new Set<string>());
  const maybe = rows?.filter((r) => until[r.key] !== 0);
  const next = maybe?.slice(0, most) ?? [];
  const unknown = next
    .filter((r) => until[r.key] === undefined)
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
            if (!ask) return Infinity;
            const end = !ask.financier || ask.financier === me ? Number(ask.expires) * 1000 : 0;
            return end > Date.now() ? end : 0;
          },
          () => Infinity,
        )
        .then((end) => setUntil((all) => ({ ...all, [key]: end })));
    }
  }, [s, unknown, me]);
  const known = next.filter((r) => until[r.key]);
  return {
    rows: rows && (known.length || !unknown) ? known : undefined,
    named,
    until,
    /** The contract has not answered for all of the next ones yet. */
    asking: unknown !== '',
    more: maybe && !unknown ? maybe.length - next.length : 0,
    closed: rows?.filter((r) => until[r.key] === 0).length ?? 0,
  };
}
