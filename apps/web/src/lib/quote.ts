'use client';
import { fromHex } from '@pledge/sdk';
import { useEffect, useState } from 'react';
import { type Session, explain } from './session';

/** The largest advance the register allows on an invoice now. `error` says why there is none, and `again` asks once more. */
export function useQuote({ registry, config }: Session, key: string) {
  const token = config.tokens.USDC;
  const [most, setMost] = useState<bigint>();
  const [error, setError] = useState<string>();
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let here = true;
    setError(undefined);
    registry
      .quote_max_advance({ key: fromHex(key), token })
      .then(({ result }) => result.unwrap())
      .then(
        (n) => here && setMost(n),
        (e: unknown) => here && setError(explain(e)),
      );
    return () => {
      here = false;
    };
  }, [registry, key, token, turn]);
  return { most, error, again: () => setTurn((n) => n + 1) };
}
