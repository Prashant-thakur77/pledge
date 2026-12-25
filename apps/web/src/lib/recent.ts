'use client';
import { fromHex, toHex } from '@pledge/sdk';
import { useCallback, useEffect, useState } from 'react';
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
    external: 0,
    registered_at: '',
    buyer_ref: toHex(r.buyer_ref),
    issued: Number(r.issued),
    due: Number(r.due),
  };
}

/**
 * Invoices made in this tab. They come from the contract itself, so they show
 * at once and stay right when the index is behind.
 */
export function useRecent(s: Session) {
  const [recent, setRecent] = useState<Row[]>([]);
  const refresh = useCallback(
    async (key: string) => {
      const read = async () => {
        const row = await fromContract(s, key).catch(() => undefined);
        if (row) setRecent((old) => [row, ...old.filter((r) => r.key !== key)]);
        return row;
      };
      for (let i = 0; i < 5 && !(await read()); i++) await new Promise((done) => setTimeout(done, 1500));
      // One RPC server may be a ledger behind another, so it looks once more.
      setTimeout(() => void read(), 6000);
    },
    [s],
  );
  /** The index's list with the recent invoices on top. The index wins where it knows of a later step, such as a sale made elsewhere. */
  const merge = (rows: Row[] | undefined) => {
    if (!rows && !recent.length) return undefined;
    const listed = new Map(rows?.map((r) => [r.key, r]));
    const own = recent.map((r) => {
      const row = listed.get(r.key);
      return row && (row.status > r.status || (row.status === r.status && row.owner === r.owner && row.owner))
        ? row
        : r;
    });
    return [...own, ...(rows ?? []).filter((r) => !own.some((o) => o.key === r.key))];
  };
  return { refresh, merge };
}

/** The invoice named in the address bar, so that one desk can hand it to the next. It is read from the contract. */
export function useNamed(refresh: (key: string) => Promise<void>): string | undefined {
  const [key, setKey] = useState<string>();
  useEffect(() => {
    const named = new URLSearchParams(location.search).get('key');
    if (named && /^[0-9a-f]{64}$/.test(named)) {
      setKey(named);
      void refresh(named);
    }
  }, [refresh]);
  return key;
}
