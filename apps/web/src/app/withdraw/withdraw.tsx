'use client';
import type { Wallet } from '@pledge/wallet';
import { useEffect, useRef, useState } from 'react';
import { WithAccount } from '@/components/account';
import { Id, Notice, TaskButton, Verdict, useTask } from '@/components/ui';
import { type AnchorTransaction, endedBadly, payAnchor, signIn, stageOf, startWithdrawal, withdrawal } from '@/lib/anchor';
import { amount, atMost, parseAmount } from '@/lib/format';
import { type Session, relay } from '@/lib/session';

const STEPS = ['Sign in to the anchor', 'Fill in its form', 'Send the USDC', 'Paid out'];

export function Withdraw() {
  return (
    <WithAccount desk="seller" wantsMoney why="Use the account that received your advance." seal="/withdraw" steps={["Use the account that received your advance.", "Sign in to the test anchor with that account.", "Fill in the anchor’s form. Invented details are fine.", "Send the USDC. The anchor reports the payout; no bank is contacted."]}>
      {(s, wallet, { usdc, refresh }) => <Flow s={s} wallet={wallet} usdc={usdc} refresh={refresh} />}
    </WithAccount>
  );
}

function Flow({ s, wallet, usdc, refresh }: { s: Session; wallet: Wallet; usdc: bigint; refresh: () => void }) {
  const task = useTask();
  const [text, setText] = useState('2');
  const [open, setOpen] = useState<{ token: string; id: string; url: string }>();
  const [state, setState] = useState<AnchorTransaction>();
  const [paid, setPaid] = useState<string>();
  const [silent, setSilent] = useState(false);
  const sending = useRef(false);
  const units = parseAmount(text, 2);
  const allowed = units !== undefined && units >= 100n && units <= 1000n;

  const ended = endedBadly(state);
  const over = ended !== undefined || state?.status === 'completed';

  useEffect(() => {
    if (!open || over) return;
    const timer = setInterval(() => { void withdrawal(open.token, open.id).then((t) => { setState(t); setSilent(false); }, () => setSilent(true)); }, 3000);
    return () => clearInterval(timer);
  }, [open, over]);

  const begin = async () => {
    // Opened before any waiting, or the browser would block the window.
    const popup = window.open('', 'anchor', 'width=500,height=800');
    try {
      const token = await signIn(s.net, wallet);
      const started = await startWithdrawal(token, wallet.address, text.trim());
      setOpen({ token, ...started });
      if (popup) popup.location.href = started.url;
    } catch (e) {
      popup?.close();
      throw e;
    }
  };
  const pay = async () => {
    if (sending.current || !state) return;
    sending.current = true;
    try {
      setPaid((await payAnchor(s.net, s.config.tokens.USDC, wallet, state, relay)).hash);
      refresh();
    } finally { sending.current = false; }
  };
  const again = () => { setOpen(undefined); setState(undefined); setPaid(undefined); };
  const at = open && !state ? 1 : paid && stageOf(state) === 2 ? 3 : stageOf(state);
  return (
    <section className="wrap mt-10">
      <div className="sheet grid gap-8 p-6 md:grid-cols-[16rem_1fr] md:p-8">
        <ol className="grid content-start gap-3">
          {STEPS.map((name, i) => (
            <li key={name} aria-current={i === at ? 'step' : undefined} className={i === at ? 'font-bold' : i < at ? 'text-ok' : 'text-ink-2'}>
              <span className="figure mr-2">{i + 1}</span>{name}{i < at && <span className="sr-only"> (done)</span>}
            </li>
          ))}
        </ol>
        <div className="grid max-w-xl content-start gap-5" aria-live="polite">
          {at === 0 && (
            <>
              <label className="field max-w-60"><span>Amount in USDC</span><input className="input figure" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} />
                <small className="text-ink-2">The test anchor takes 1 to 10. You have {atMost(usdc)}.</small></label>
              <div><TaskButton task={task} name="begin" busyText="Signing in…" disabled={!allowed || usdc < units * 100_000n} onRun={begin}>Sign in and continue</TaskButton></div>
            </>
          )}
          {at === 1 && open && <p>Fill in the form in the anchor&rsquo;s window. Invented details are fine. <a className="link" href={open.url} target="anchor">Open the window again</a></p>}
          {at === 2 && state && (
            <>
              <p>The anchor is waiting for <strong>{state.amount_in} USDC</strong>.</p>
              <div><TaskButton task={task} name="pay" busyText="Sending…" onRun={pay}>Send {state.amount_in} USDC</TaskButton></div>
            </>
          )}
          {ended && (
            <Notice tone="bad">{ended}{state?.message && <> It says: &ldquo;{state.message}&rdquo;.</>}</Notice>
          )}
          {silent && !over && <Notice>The test anchor does not answer at the moment. This page keeps asking.</Notice>}
          {at === 3 && !ended && <p>The anchor is processing your payment. This takes up to a minute.</p>}
          {at === 4 && <div><Verdict ok>Completed</Verdict><p className="mt-2">The test anchor took {state?.amount_in} USDC and reports a payout of {state?.amount_out ?? state?.amount_in}. The difference is its fee. A real anchor would have sent local money to your bank.</p></div>}
          {over && <div><button type="button" className="btn btn-line" onClick={again}>Withdraw again</button></div>}
          {paid && <p className="text-ink-2">Your payment: <Id value={paid} kind="tx" n={8} /></p>}
          {task.error && <Notice tone="bad">{task.error}</Notice>}
        </div>
      </div>
    </section>
  );
}
