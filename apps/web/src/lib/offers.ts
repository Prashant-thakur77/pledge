'use client';
// The index knows that an invoice is on offer. For whom, for how much and until when, only the contract says.
import { fromHex } from '@pledge/sdk';
import { useEffect, useRef, useState } from 'react';
import type { Row } from './records';
import type { Session } from './session';

export interface Terms {
  /** When the offer ends, in milliseconds. 0 for one that this visitor cannot take, and no end while only the index has said that there is an offer. */
  until: number;
  /** The least that the seller accepts. */
  least?: bigint;
  /** It was made to this visitor alone. */
  named?: boolean;
}

/**
 * The first `most` of these invoices that `me` may take, or that anyone may if nobody is named here. `rows` stays undefined until the
 * contract has answered for one of them. `closed` counts those that were for somebody else,
 * or too old. `terms` are those of the others: one that ends while the page is open keeps its line. When something happens to an invoice,
 * the contract is asked again, since its seller may have offered it anew.
 */
export function useOpenOffers(s: Session, rows: Row[] | undefined, most: number, me?: string) {
  const [terms, setTerms] = useState<
    Record<string, Terms & { /** What had happened to the invoice by then. */ as: string }>
  >({});
  const asked = useRef(new Map<string, string>());
  const maybe = rows?.filter((r) => terms[r.key]?.until !== 0);
  const next = maybe?.slice(0, most) ?? [];
  const unknown = next.filter((r) => !terms[r.key]);
  const changed = rows?.filter((r) => terms[r.key] && r.last_event && r.last_event !== terms[r.key]!.as) ?? [];
  const asking = [...unknown, ...changed].map((r) => `${r.key} ${r.last_event ?? ''}`).join();
  useEffect(() => {
    for (const one of asking.split(',').filter(Boolean)) {
      const [key, as] = one.split(' ') as [string, string];
      if (asked.current.get(key) === as) continue;
      const anew = asked.current.has(key);
      asked.current.set(key, as);
      const ask = () =>
        void s.registry
          .offer({ key: fromHex(key) })
          .then(
            ({ result: offer }): Terms | undefined => {
              // Another server may have an offer that this one has not seen yet. If there is none, the contract says so to whoever takes it.
              if (!offer) return { until: Infinity };
              const named = !!me && offer.financier === me;
              const end = !offer.financier || named ? Number(offer.expires) * 1000 : 0;
              return { until: end > Date.now() ? end : 0, least: offer.min_advance, named };
            },
            () => undefined,
          )
          .then((found) => {
            // An answer about an older offer must not undo that about a newer one, and silence must not undo any.
            if (asked.current.get(key) === as)
              setTerms((all) =>
                !found && all[key]?.as === as ? all : { ...all, [key]: { ...(found ?? { until: Infinity }), as } },
              );
          });
      ask();
      // The server that was asked may be a ledger behind the index, and have only the offer before this one.
      if (anew) setTimeout(ask, 6_000);
    }
  }, [s, asking, me]);
  const known = next.filter((r) => terms[r.key]);
  return {
    rows: rows && (known.length || !unknown.length) ? known : undefined,
    terms,
    /** The contract has not answered for all of the next ones yet. */
    asking: unknown.length > 0,
    more: maybe && !unknown.length ? maybe.length - next.length : 0,
    closed: rows?.filter((r) => terms[r.key]?.until === 0).length ?? 0,
  };
}
