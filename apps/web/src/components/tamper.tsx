'use client';
// The published government sample, checked live by the contract. Changing any
// character makes the contract refuse it. A visitor can put in an e-invoice of
// their own: the contract holds the real keys.
import { type Derived, native, utf8 } from '@/lib/contract';
import { useCallback, useEffect, useRef, useState } from 'react';
import { dayInIndia, money } from '@/lib/format';
import { accountsLocal } from '@/lib/results';
import { explain, refusedBy, registryCall, useSession } from '@/lib/session';
import { QrInput } from './qr-input';
import { Seal } from './seal';
import { Id, Spinner, Verdict } from './ui';
import { simulate } from '@pledge/wallet';

type Answer =
  | { ok: true; test: boolean; face: string; issued: string; instructions: number; ledger: number }
  | { ok: false; message: string; silent: boolean };
const NEXT = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** No signed QR code comes near this. */
const LONGEST = 4_000;
const other = (c: string) => NEXT[(NEXT.indexOf(c) + 1 + Math.floor(Math.random() * 60)) % 64]!;

export function Tamper({ sample }: { sample: string }) {
  const { session, error } = useSession();
  const [own, setOwn] = useState('');
  const original = own.trim() || sample;
  const [text, setText] = useState(sample);
  const [answer, setAnswer] = useState<Answer>();
  const [checking, setChecking] = useState(true);
  const latest = useRef(0);
  const box = useRef<HTMLDetailsElement>(null);

  const check = useCallback(
    async (token: string) => {
      if (!session) return;
      const turn = ++latest.current;
      if (token.length > LONGEST) {
        setAnswer({ ok: false, message: 'This is too long to be the signed QR code of an e-invoice.', silent: false });
        setChecking(false);
        return;
      }
      setChecking(true);
      const func = registryCall(session, 'inspect', {
        seller: session.config.showcase?.factor_a ?? session.config.usdc_issuer,
        evidence: { tag: 'IndiaQr', values: [utf8(token)] },
      });
      let next: Answer;
      try {
        const sim = await simulate(session.net, func);
        const d = native<Derived>(sim.result!.retval);
        next = {
          ok: true,
          test: d.test_key,
          face: money(d.face, d.currency),
          issued: dayInIndia(d.issued),
          instructions: Number(sim.transactionData.build().resources.instructions),
          ledger: sim.latestLedger,
        };
      } catch (e) {
        next = { ok: false, message: explain(e), silent: !refusedBy(e) };
      }
      if (turn !== latest.current) return;
      setAnswer(next);
      setChecking(false);
    },
    [session],
  );

  /** An empty text brings the published sample back. */
  const take = (token: string) => {
    setOwn(token);
    setText(token.trim() || sample);
  };

  useEffect(() => {
    // Whoever types or pastes in parts is not asked about after every letter.
    const wait = setTimeout(() => void check(original), original === sample ? 0 : 400);
    return () => clearTimeout(wait);
  }, [check, original, sample]);

  // A link to /#your-own opens the box, on this page or from another.
  useEffect(() => {
    const open = () => {
      if (window.location.hash !== '#your-own' || !box.current) return;
      box.current.open = true;
      box.current.scrollIntoView({ block: 'center' });
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, []);

  // Letters, and not the units a string counts in: anything can be pasted here.
  const [letters, first] = [[...text], [...original]];
  const change = (i: number) => {
    const c = letters[i];
    if (!c || c === '.') return;
    const next = letters.map((l, at) => (at !== i ? l : c === first[i] ? other(c) : first[i])).join('');
    setText(next);
    void check(next);
  };
  const changed = letters.flatMap((c, i) => (c === first[i] ? [] : [i]));
  const restore = () => {
    setText(original);
    void check(original);
  };
  // Never the last character of a part: its low bits may be unused.
  const changeOne = () => {
    const dot = original.lastIndexOf('.');
    change(original.indexOf('.') + 10 + Math.floor(Math.random() * (dot - original.indexOf('.') - 20)));
  };

  return (
    <section aria-labelledby="tamper" className="sheet">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-5 py-3">
        <div className="flex items-center gap-3">
          <Seal id={text} size={40} className={changed.length ? 'text-red' : 'text-rose-ink'} />
          <h2 id="tamper" className="font-sans! text-[1.05rem]! font-semibold! tracking-normal!">
            {own.trim() ? 'Your e-invoice' : <>Signed e-invoice from India&rsquo;s tax portal</>}
          </h2>
        </div>
        <div className="flex gap-2">
          {changed.length > 0 ? (
            <button type="button" className="btn btn-small" onClick={restore}>
              Restore
            </button>
          ) : (
            <button type="button" className="btn btn-small" onClick={changeOne} disabled={!answer?.ok}>
              Change one character
            </button>
          )}
        </div>
      </div>
      {/* Pointer users can pick any character. The button above does the same for everyone else. */}
      <div
        aria-hidden="true"
        className="margin-line mx-5 my-4 cursor-pointer select-none py-1 pl-4 font-mono text-[0.63rem] leading-[1.75] break-all text-ink-2 sm:text-[0.68rem]"
        onClick={(e) => {
          const i = (e.target as HTMLElement).dataset.i;
          if (i) change(Number(i));
        }}
      >
        {letters.slice(0, LONGEST).map((c, i) => (
          <span
            key={i}
            data-i={i}
            className={changed.includes(i) ? 'bg-red px-0.5 font-bold text-white' : 'hover:bg-rose hover:text-ink'}
          >
            {c}
          </span>
        ))}
      </div>
      <div aria-live="polite" className="min-h-28 border-t border-rule px-5 py-4">
        {error ? (
          <p>{error}</p>
        ) : checking && !answer ? (
          <p className="flex items-center gap-2 text-ink-2">
            <Spinner />
            The contract is checking the signature…
          </p>
        ) : answer?.ok ? (
          <div className={checking ? 'opacity-50' : ''}>
            <Verdict ok>Signature valid</Verdict>
            <p className="mt-2">
              The contract read {answer.face}, issued {answer.issued}.{' '}
              {answer.test ? (
                'The key is a TEST key, not a government’s.'
              ) : (
                <strong>The key is a real one: India&rsquo;s tax portal signed with it.</strong>
              )}{' '}
              Reading the invoice and checking its RSA signature took{' '}
              {((answer.instructions / accountsLocal.tx_instruction_limit_testnet) * 100).toFixed(1)}% of what one
              transaction may use.
            </p>
          </div>
        ) : answer ? (
          <div className={checking ? 'opacity-50' : ''}>
            <Verdict ok={false}>{answer.silent ? 'No answer' : 'Refused'}</Verdict>
            <p className="mt-2">{answer.message}</p>
            {answer.silent && (
              <button type="button" className="btn btn-small mt-3" onClick={() => void check(text)}>
                Ask again
              </button>
            )}
          </div>
        ) : null}
        {session && !(answer && !answer.ok && answer.silent) && (
          <p className="mt-1 text-sm text-ink-2">
            Answered just now by contract <Id value={session.config.registry} kind="address" /> on{' '}
            {session.config.network}. Nothing is stored.
          </p>
        )}
      </div>
      <details ref={box} className="border-t border-rule px-5 py-2">
        <summary className="link min-h-11 w-fit cursor-pointer content-center">Check an e-invoice of your own</summary>
        <div id="your-own" className="grid gap-4 pt-2 pb-4">
          <p className="max-w-[58ch] text-[0.95rem] text-ink-2">
            An Indian e-invoice carries a signed QR code. This contract holds the keys that the government&rsquo;s two
            portals have used since September 2024. Your browser asks Stellar&rsquo;s public test server directly.
            Nothing is written to the ledger, and our server does not see it.
          </p>
          <QrInput value={own} onChange={take} />
          {own.trim() && (
            <button type="button" className="link min-h-11 w-fit" onClick={() => take('')}>
              Back to the published one
            </button>
          )}
        </div>
      </details>
    </section>
  );
}
