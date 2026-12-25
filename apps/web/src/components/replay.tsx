'use client';
// One invoice, offered again and again. Each row asks the contract now; the
// last column links to the recorded transaction.
import { parseIndiaQr, Level } from '@pledge/sdk';
import { simulate } from '@pledge/wallet';
import type { xdr } from '@stellar/stellar-sdk';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type InvoiceRecord, type Receipt, native } from '@/lib/contract';
import { amount, atMost, money } from '@/lib/format';
import { replay } from '@/lib/results';
import { type Session, explain, refusedBy, registryCall, useSession } from '@/lib/session';
import { Lock, Spinner, Verdict } from './ui';
import { fromHex } from '@pledge/sdk';

interface Row {
  who: string;
  what: string;
  ok: boolean;
  tx?: string;
}
interface Answer {
  ok: boolean;
  title: string;
  detail: string;
}
const recorded = (outcome: string) => replay.steps.find((s) => s.outcome === outcome)?.link;

const ROWS: Row[] = [
  { who: 'Seller', what: 'Registers a signed test invoice', ok: true, tx: recorded('REGISTERED') },
  {
    who: 'Financier A',
    what: 'Asks to finance it at twice the signed amount',
    ok: false,
    tx: recorded('AmountExceedsSigned'),
  },
  { who: 'Financier A', what: 'Finances the signed amount', ok: true, tx: recorded('PLEDGED') },
  {
    who: 'Financier B',
    what: 'Tries to finance an invoice Financier A holds',
    ok: false,
    tx: recorded('AlreadyPledged'),
  },
  { who: 'Buyer', what: 'Pays that invoice', ok: true, tx: recorded('PAID') },
];

async function ask<T>(s: Session, fn: string, args: object): Promise<T> {
  const sim = await simulate(s.net, registryCall(s, fn, args));
  return native<T>((sim.result as { retval: xdr.ScVal }).retval);
}

async function answer(s: Session, row: number): Promise<Answer> {
  const show = s.config.showcase!;
  const token = s.config.tokens.USDC;
  const [free, taken] = [fromHex(show.free.key), fromHex(show.taken.key)];
  const pledge = (factor: string, key: Uint8Array, advance: bigint) =>
    ask<Receipt>(s, 'pledge', { factor, key, advance, token, min_level: Level.GovSigned });
  switch (row) {
    case 0: {
      const invoice = parseIndiaQr(show.free.document);
      const r = await ask<InvoiceRecord>(s, 'record', { key: free });
      return {
        ok: true,
        title: 'Registered',
        detail: `${money(r.face, 'INR')}, read from the signed document ${invoice.documentNumber}`,
      };
    }
    case 1: {
      const quote = await ask<bigint>(s, 'quote_max_advance', { key: free, token });
      await pledge(show.factor_a, free, quote * 2n);
      return { ok: true, title: 'Accepted', detail: '' };
    }
    case 2: {
      const quote = await ask<bigint>(s, 'quote_max_advance', { key: free, token });
      const r = await pledge(show.factor_a, free, quote);
      return {
        ok: true,
        title: 'Locked and advanced',
        detail: `${atMost(r.advance)} USDC to the seller, in the same transaction`,
      };
    }
    case 3: {
      const r = await ask<InvoiceRecord>(s, 'record', { key: taken });
      await pledge(show.factor_b, taken, r.advance);
      return { ok: true, title: 'Accepted', detail: '' };
    }
    default: {
      const paid = await ask<bigint>(s, 'pay', {
        payer: show.factor_b,
        key: taken,
        amount: 1_000n * 10_000_000n,
        token,
      });
      return { ok: true, title: 'Paid to Financier A', detail: `${amount(paid)} USDC, the amount owed and no more` };
    }
  }
}

export function Replay() {
  const { session, error } = useSession();
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [seconds, setSeconds] = useState<number>();
  const [running, setRunning] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  const run = useCallback(async () => {
    if (!session?.config.showcase) return;
    setRunning(true);
    setAnswers([]);
    setSeconds(undefined);
    const t = performance.now();
    let silent = false;
    for (let i = 0; i < ROWS.length; i++) {
      const got = await answer(session, i).catch((e): Answer => {
        const refused = refusedBy(e);
        silent ||= !refused;
        return { ok: false, title: refused ? 'Refused' : 'No answer', detail: explain(e) };
      });
      setAnswers((a) => [...a, got]);
    }
    if (!silent) setSeconds((performance.now() - t) / 1000);
    setRunning(false);
  }, [session]);

  useEffect(() => {
    if (!session || !box.current) return;
    const seen = new IntersectionObserver(
      ([e]) => {
        // On a very small screen a third of the box never shows at once.
        const enough = e && (e.intersectionRatio >= 0.35 || e.intersectionRect.height >= innerHeight / 2);
        if (enough && !started.current) {
          started.current = true;
          void run();
        }
      },
      { threshold: [0.05, 0.1, 0.15, 0.2, 0.25, 0.35] },
    );
    seen.observe(box.current);
    return () => seen.disconnect();
  }, [session, run]);

  return (
    <div ref={box} className="sheet">
      <ol className="rows">
        {ROWS.map((row, i) => {
          const a = answers[i];
          const now = running && i === answers.length;
          const held = a?.ok && i === 2;
          return (
            <li
              key={row.what}
              className={`grid gap-x-6 gap-y-1 px-5 py-4 md:grid-cols-[7rem_1fr_1.25fr_6.5rem] md:items-start ${held ? 'bg-taken-wash' : ''}`}
            >
              <span className="font-bold">{row.who}</span>
              <span>{row.what}</span>
              <span className="min-h-12" aria-live="polite">
                {a ? (
                  <span className="write block">
                    {held ? (
                      <span className="chip stamp border-taken bg-taken text-paper">
                        <Lock className="size-3" />
                        {a.title}
                      </span>
                    ) : (
                      <Verdict ok={a.ok}>{a.title}</Verdict>
                    )}
                    <span className="mt-1 block text-[0.95rem] text-ink-2">{a.detail}</span>
                  </span>
                ) : now ? (
                  <span className="flex items-center gap-2 text-ink-2">
                    <Spinner />
                    Asking the contract
                  </span>
                ) : null}
              </span>
              {row.tx ? (
                <a className="link justify-self-start text-[0.95rem]" href={row.tx} target="_blank" rel="noreferrer">
                  Transaction<span className="sr-only">: {row.what}, recorded run</span>
                </a>
              ) : (
                <span />
              )}
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-rule px-5 py-3">
        <p className="max-w-[60ch] text-[0.95rem] text-ink-2">
          {error ?? (seconds ? `The contract answered all five in ${seconds.toFixed(1)} seconds. ` : '')}
          These are simulations, so the invoice stays free for the next visitor. That is why the last two rows ask about
          a second invoice, which Financier A really holds. The links open the same steps from one recorded run with a
          single invoice.
        </p>
        <button type="button" className="btn btn-line btn-small" onClick={run} disabled={running || !session}>
          Ask again
        </button>
      </div>
    </div>
  );
}
