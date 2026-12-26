'use client';
import { fromHex, toHex } from '@pledge/sdk';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Row } from './records';
import type { Session } from './session';

/** Reads one invoice from the contract, in the shape the index uses. */
export async function fromContract(s: Session, key: string): Promise<Row | undefined> {
  const [{ result: r }, { result: offer }] = await Promise.all([
    s.registry.record({ key: fromHex(key) }),
    s.registry.offer({ key: fromHex(key) }),
  ]);
  if (!r) return undefined;
  return {
    key,
    seller: r.seller,
    level: r.level,
    jurisdiction: r.jurisdiction,
    face: String(r.face),
    currency: r.currency,
    test_key: Number(r.test_key),
    status: r.status,
    offered: Number(offer != null),
    owner: r.owner ?? null,
    token: r.token ?? null,
    advance: String(r.advance),
    owed: String(r.owed),
    paid: String(r.paid),
    external: null,
    registered_at: '',
    buyer_ref: toHex(r.buyer_ref),
    issued: Number(r.issued),
    due: Number(r.due),
    // The contract keeps no history. An offer made anew ends at another time.
    last_event: offer ? String(offer.expires) : undefined,
  };
}

/** The contract does not say how the financier pays. What the index said of it before still holds for the same owner. */
export const withMeans = (read: Row, before: Row): Row =>
  read.external === null && before.owner === read.owner ? { ...read, external: before.external } : read;

/** Of what the contract said a moment ago and what the index has, the one that knows more. The index wins once it has seen a later step, such as a sale made elsewhere. */
export function newer(read: Row, listed: Row | undefined): Row {
  if (!listed) return read;
  const same = listed.status === read.status && !!listed.owner && listed.owner === read.owner;
  if (listed.status > read.status || (same && BigInt(listed.paid) >= BigInt(read.paid))) return listed;
  return withMeans(read, listed);
}

/**
 * Invoices this tab has worked on. They come from the contract itself, so they show at once and stay right when the index is behind.
 * The index drops an invoice that is sold or paid, so the contract is asked again for as long as the page is open.
 */
export function useRecent(s: Session) {
  const [recent, setRecent] = useState<Row[]>([]);
  /** The invoices to ask about, each with the number of the question that was answered last. */
  const asked = useRef(new Map<string, number>());
  const questions = useRef(0);
  const read = useCallback(
    async (key: string) => {
      const mine = ++questions.current;
      const row = await fromContract(s, key).catch(() => undefined);
      // A slow answer to an earlier question must not undo a later one.
      if (!row || mine < (asked.current.get(key) ?? 0)) return row;
      asked.current.set(key, mine);
      // One that is here already keeps its place, so that no line moves under the cursor.
      setRecent((old) => (old.some((r) => r.key === key) ? old.map((r) => (r.key === key ? row : r)) : [row, ...old]));
      return row;
    },
    [s],
  );
  const refresh = useCallback(
    async (key: string) => {
      if (!asked.current.has(key)) asked.current.set(key, 0);
      for (let i = 0; i < 5 && !(await read(key)); i++) await new Promise((done) => setTimeout(done, 1500));
      // One RPC server may be a ledger behind another, so it looks once more.
      setTimeout(() => void read(key), 6000);
    },
    [read],
  );
  useEffect(() => {
    const again = setInterval(() => {
      if (!document.hidden) for (const key of asked.current.keys()) void read(key);
    }, 20_000);
    return () => clearInterval(again);
  }, [read]);
  /** The index's list with the recent invoices on top. */
  const merge = (rows: Row[] | undefined) => {
    if (!rows && !recent.length) return undefined;
    const listed = new Map(rows?.map((r) => [r.key, r]));
    const own = recent.map((r) => newer(r, listed.get(r.key)));
    return [...own, ...(rows ?? []).filter((r) => !own.some((o) => o.key === r.key))];
  };
  /** The index's list as it is, each line in its latest state. */
  const latest = (rows: Row[] | undefined) =>
    rows?.map((row) => {
      const own = recent.find((r) => r.key === row.key);
      return own ? newer(own, row) : row;
    });
  return { refresh, merge, latest };
}

/** The invoice named in the address bar, so that one desk can hand it to the next. It is read from the contract. */
export function useNamed(refresh: (key: string) => Promise<void>): string | undefined {
  const [key, setKey] = useState<string>();
  useEffect(() => {
    const named = new URLSearchParams(location.search).get('key');
    if (!named || !/^[0-9a-f]{64}$/.test(named)) return;
    setKey(named);
    void refresh(named);
  }, [refresh]);
  return key;
}
