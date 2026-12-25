'use client';
import { Level } from '@pledge/sdk';
import { useEffect, useState } from 'react';
import { InvoiceLine } from '@/components/invoice-line';
import { Unread } from '@/components/ui';
import { useOpenOffers } from '@/lib/offers';
import { type Row, get, useApi } from '@/lib/records';
import type { Session } from '@/lib/session';

/** How many invoices a list shows at first. */
export const FIRST = 8;
const PAGE = 50;
/** How many older pages of offers are read at most. */
const OLDER = 5;
const OFFERS = `/api/records?offered=1&visitors=1&limit=${PAGE}`;

/** The load tests left hundreds of offers. They are in the explorer, not here. One invoice is kept free for the home page. */
export function useOffers(s: Session) {
  const queue = useApi<{ records: Row[] }>(OFFERS, 8);
  const [older, setOlder] = useState<Row[][]>([]);
  const newest = queue.data?.records;
  const last = older.at(-1) ?? newest;
  const from =
    last?.length === PAGE && older.length < OLDER ? `${last.at(-1)!.registered_at},${last.at(-1)!.key}` : undefined;
  const newer = new Set(newest?.map((r) => r.key));
  const all = newest && [...newest, ...older.flat().filter((r) => !newer.has(r.key))];
  return {
    list: queue,
    offers: all?.filter((r) => r.key !== s.config.showcase?.free.key),
    reload: async () => {
      await queue.reload();
      setOlder([]);
    },
    /** Where the next older page starts, if there is one, and how to add it. */
    from,
    add: (rows: Row[]) => setOlder((pages) => [...pages, rows]),
  };
}

/** Reads older offers while fewer than `wanted` of the listed ones can be taken. Offers made to somebody else cannot push the others out of sight. */
export function useOlder(
  { from, add }: ReturnType<typeof useOffers>,
  open: { rows?: Row[]; asking: boolean },
  wanted: number,
) {
  const short = !!from && !open.asking && !!open.rows && open.rows.length < wanted;
  useEffect(() => {
    if (!short) return;
    let here = true;
    get<{ records: Row[] }>(`${OFFERS}&before=${encodeURIComponent(from)}`).then(
      ({ records }) => {
        if (here) add(records);
      },
      () => undefined,
    );
    return () => {
      here = false;
    };
    // `add` is new on every render and does the same each time.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [short, from]);
}

/** What is on offer, for visitors without an account. */
export function Preview({ s }: { s: Session }) {
  const queue = useOffers(s);
  // The same proof that the desk itself starts with.
  const open = useOpenOffers(
    s,
    queue.offers?.filter((r) => r.level >= Level.GovSigned),
    4,
  );
  useOlder(queue, open, 4);
  const offers = open.rows;
  const taken = useApi<{ records: Row[] }>('/api/records?status=1,2&visitors=1&limit=4', 15);
  return (
    <>
      <section className="wrap mt-16" aria-labelledby="preview">
        <h2 id="preview">On offer now</h2>
        <p className="mt-3 max-w-[62ch] text-ink-2">
          Invoices with a signature that the contract checked. Open an account above to finance one.
        </p>
        <div className="sheet rows mt-6">
          <Unread of={queue.list} />
          {offers?.length === 0 && (
            <p className="px-5 py-6">Nothing at the moment. With an account you can ask the demo seller for one.</p>
          )}
          {offers?.map((r) => (
            <InvoiceLine key={r.key} row={r} />
          ))}
        </div>
      </section>
      <section className="wrap mt-16" aria-labelledby="preview-taken">
        <h2 id="preview-taken">Already financed</h2>
        <p className="mt-3 max-w-[62ch] text-ink-2">The contract refuses these to everyone else.</p>
        <div className="sheet rows mt-6">
          <Unread of={taken} />
          {taken.data?.records.map((r) => (
            <InvoiceLine key={r.key} row={r} />
          ))}
        </div>
      </section>
    </>
  );
}
