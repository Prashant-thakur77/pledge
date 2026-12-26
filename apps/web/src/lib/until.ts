'use client';
import { useEffect, useState } from 'react';

/** Asks until there is an answer: after a failure again every few seconds. True while the last try failed. `ask` must stay the same between renders. */
export function useUntilAnswered(ask: () => Promise<unknown>, wait = 8_000): boolean {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let here = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const once = () =>
      void ask().then(
        () => here && setFailed(false),
        () => {
          if (!here) return;
          setFailed(true);
          timer = setTimeout(once, wait);
        },
      );
    once();
    return () => {
      here = false;
      clearTimeout(timer);
    };
  }, [ask, wait]);
  return failed;
}

/** Reads again after a step, whatever came of it: now, and once more a little later, because the server that is asked may be a ledger behind. */
export function readAgain(read: () => Promise<unknown>) {
  for (const wait of [0, 6_000]) setTimeout(() => void read().catch(() => undefined), wait);
}
