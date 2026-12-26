'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { fromContract, withMeans } from './recent';
import type { Row } from './records';
import type { Session } from './session';

/** Tells the list whether one of its lines has to stay. */
export type Stay = (key: string, on: boolean) => void;

/**
 * The index drops an invoice from a list as soon as it is sold or paid. If its line went at once, the next invoice would stand under the
 * cursor while the first step still runs, and whoever was refused would never read why. So a line stays where it is while its step runs and
 * while its error is there to read. Once the index has dropped the invoice, the line shows what the contract says of it, asked again every
 * few seconds: somebody else may take it while it stands there.
 */
export function useStay(s: Session, rows: Row[] | undefined): { rows: Row[] | undefined; stay: Stay } {
  const [kept, setKept] = useState<{ row: Row; at: number }[]>([]);
  const dropped = kept.filter((k) => !rows?.some((r) => r.key === k.row.key));
  const all = rows && [...rows];
  for (const { row, at } of [...dropped].sort((a, b) => a.at - b.at)) all?.splice(at, 0, row);

  const shown = useRef<Row[]>([]);
  useEffect(() => {
    shown.current = all ?? [];
  });
  const stay = useCallback<Stay>(
    (key, on) =>
      setKept((old) => {
        const at = shown.current.findIndex((r) => r.key === key);
        const has = old.some((k) => k.row.key === key);
        if (on) return has || at < 0 ? old : [...old, { row: shown.current[at]!, at }];
        return has ? old.filter((k) => k.row.key !== key) : old;
      }),
    [],
  );

  const unlisted = dropped.map((k) => k.row.key).join();
  useEffect(() => {
    if (!unlisted) return;
    const ask = () => {
      for (const key of unlisted.split(',')) {
        fromContract(s, key).then(
          (row) => {
            if (row) setKept((old) => old.map((k) => (k.row.key === key ? { ...k, row: withMeans(row, k.row) } : k)));
          },
          () => undefined,
        );
      }
    };
    ask();
    const again = setInterval(ask, 5000);
    return () => clearInterval(again);
  }, [s, unlisted]);
  return { rows: all, stay };
}

/** For a line of such a list: it stays while a step runs or has failed. */
export function useStaying(stay: Stay, key: string, busy: boolean) {
  useEffect(() => {
    stay(key, busy);
  }, [stay, key, busy]);
  useEffect(() => () => stay(key, false), [stay, key]);
}
