'use client';
import { useEffect, useState } from 'react';
import { PROOF_VERSION } from './private';
import type { Session } from './session';

/**
 * Whether the register on this network takes proofs, or `undefined` while it has not answered. It is asked again until
 * it does: a change of its code can go live while a page is open.
 */
export function useTakesProofs(s?: Session): boolean | undefined {
  const registry = s?.registry;
  const [takes, setTakes] = useState<boolean>();
  useEffect(() => {
    if (!registry || takes) return;
    let here = true;
    const ask = () =>
      void registry.version().then(
        ({ result }) => here && setTakes(result >= PROOF_VERSION),
        () => undefined,
      );
    ask();
    const again = setInterval(ask, takes === undefined ? 5_000 : 30_000);
    return () => {
      here = false;
      clearInterval(again);
    };
  }, [registry, takes]);
  return takes;
}
