'use client';
import { meaningOf } from '@pledge/sdk';
import { useEffect, useState } from 'react';
import { address, bytes32, read } from './market';
import { patiently } from './recover';
import { type Session, explain } from './session';

/** The largest advance the register allows on an invoice now, in USDC. A server that has not seen the invoice yet is asked again. */
export const quoteOf = ({ net, config }: Pick<Session, 'net' | 'config'>, key: string): Promise<bigint> =>
  patiently([20], () =>
    read(
      { net },
      config.registry,
      'quote_max_advance',
      [bytes32(key), address(config.tokens.USDC)],
      // Not the client's own reader: it has no words for some refusals, such as a rate that is too old.
      meaningOf,
    ),
  );

/** The same for a line of a desk. `error` says why there is no quote, and `again` asks once more. */
export function useQuote({ net, config }: Session, key: string) {
  const [most, setMost] = useState<bigint>();
  const [error, setError] = useState<string>();
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let here = true;
    setError(undefined);
    quoteOf({ net, config }, key).then(
      (n) => here && setMost(n),
      (e: unknown) => here && setError(explain(e)),
    );
    return () => {
      here = false;
    };
  }, [net, config, key, turn]);
  return { most, error, again: () => setTurn((n) => n + 1) };
}
