'use client';
// The published government sample, checked live by the contract. Changing any
// character makes the contract refuse it.
import { type Derived, native, utf8 } from '@/lib/contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { day, money } from '@/lib/format';
import { accountsLocal } from '@/lib/results';
import { explain, refusedBy, registryCall, useSession } from '@/lib/session';
import { Seal } from './seal';
import { Id, Spinner, Verdict } from './ui';
import { simulate } from '@pledge/wallet';

type Answer = { ok: true; face: string; issued: string; instructions: number; ledger: number } | { ok: false; message: string; silent: boolean };
const NEXT = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const other = (c: string) => NEXT[(NEXT.indexOf(c) + 1 + Math.floor(Math.random() * 60)) % 64]!;

export function Tamper({ sample }: { sample: string }) {
  const { session, error } = useSession();
  const [text, setText] = useState(sample);
  const [answer, setAnswer] = useState<Answer>();
  const [checking, setChecking] = useState(true);
  const latest = useRef(0);

  const check = useCallback(async (token: string) => {
    if (!session) return;
    const turn = ++latest.current;
    setChecking(true);
    const func = registryCall(session, 'inspect', {
      seller: session.config.showcase?.factor_a ?? session.config.usdc_issuer, evidence: { tag: 'IndiaQr', values: [utf8(token)] },
    });
    let next: Answer;
    try {
      const sim = await simulate(session.net, func);
      const d = native<Derived>(sim.result!.retval);
      next = {
        ok: true, face: money(d.face, d.currency), issued: day(d.issued),
        instructions: Number(sim.transactionData.build().resources.instructions), ledger: sim.latestLedger,
      };
    } catch (e) {
      next = { ok: false, message: explain(e), silent: !refusedBy(e) };
    }
    if (turn !== latest.current) return;
    setAnswer(next);
    setChecking(false);
  }, [session]);

  useEffect(() => { void check(sample); }, [check, sample]);

  const change = (i: number) => {
    const c = text[i]!;
    if (c === '.') return;
    const next = text.slice(0, i) + (c === sample[i] ? other(c) : sample[i]) + text.slice(i + 1);
    setText(next);
    void check(next);
  };
  const changed = [...text].flatMap((c, i) => (c === sample[i] ? [] : [i]));
  const restore = () => { setText(sample); void check(sample); };
  // Never the last character of a part: its low bits may be unused.
  const changeOne = () => { const dot = sample.lastIndexOf('.'); change(sample.indexOf('.') + 10 + Math.floor(Math.random() * (dot - sample.indexOf('.') - 20))); };

  return (
    <section aria-labelledby="tamper" className="sheet">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-5 py-3">
        <div className="flex items-center gap-3"><Seal id={text} size={40} className={changed.length ? 'text-red' : 'text-rose-ink'} /><h2 id="tamper" className="font-sans! text-[1.05rem]! font-semibold! tracking-normal!">Signed e-invoice from India&rsquo;s tax portal</h2></div>
        <div className="flex gap-2">
          {changed.length > 0
            ? <button type="button" className="btn btn-small" onClick={restore}>Restore</button>
            : <button type="button" className="btn btn-small" onClick={changeOne} disabled={!session}>Change one character</button>}
        </div>
      </div>
      {/* Pointer users can pick any character. The button above does the same for everyone else. */}
      <div aria-hidden="true" className="margin-line mx-5 my-4 cursor-pointer select-none py-1 pl-4 font-mono text-[0.63rem] leading-[1.75] break-all text-ink-2 sm:text-[0.68rem]"
        onClick={(e) => { const i = (e.target as HTMLElement).dataset.i; if (i) change(Number(i)); }}>
        {[...text].map((c, i) => (
          <span key={i} data-i={i} className={changed.includes(i) ? 'bg-red px-0.5 font-bold text-white' : 'hover:bg-rose hover:text-ink'}>{c}</span>
        ))}
      </div>
      <div aria-live="polite" className="min-h-28 border-t border-rule px-5 py-4">
        {error ? <p>{error}</p> : checking && !answer ? <p className="flex items-center gap-2 text-ink-2"><Spinner />The contract is checking the signature…</p>
          : answer?.ok ? (
            <div className={checking ? 'opacity-50' : ''}>
              <Verdict ok>Signature valid</Verdict>
              <p className="mt-2">The contract read {answer.face}, issued {answer.issued}. Checking the RSA signature and reading the invoice took {((answer.instructions / accountsLocal.tx_instruction_limit_testnet) * 100).toFixed(1)}% of what one transaction may use.</p>
            </div>
          ) : answer ? (
            <div className={checking ? 'opacity-50' : ''}>
              <Verdict ok={false}>{answer.silent ? 'No answer' : 'Refused'}</Verdict>
              <p className="mt-2">{answer.message}</p>
            </div>
          ) : null}
        {session && !(answer && !answer.ok && answer.silent) && <p className="mt-1 text-sm text-ink-2">Answered just now by contract <Id value={session.config.registry} kind="contract" /> on {session.config.network}. Nothing is stored.</p>}
      </div>
    </section>
  );
}
