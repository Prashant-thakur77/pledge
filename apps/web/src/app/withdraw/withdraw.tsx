'use client';
import type { Wallet } from '@pledge/wallet';
import { useEffect, useRef, useState } from 'react';
import { WithAccount } from '@/components/account';
import { AmountHint, FieldRow, Id, Notice, TaskButton, Verdict, useTask } from '@/components/ui';
import {
  type AnchorTransaction,
  endedBadly,
  payAnchor,
  signIn,
  stageOf,
  startWithdrawal,
  withdrawal,
} from '@/lib/anchor';
import { amount, atMost, moment, parseAmount } from '@/lib/format';
import { kept } from '@/lib/keep';
import { asker } from '@/lib/records';
import { lookFirst } from '@/lib/recover';
import { type Session, refusedBy, relay } from '@/lib/session';

const STEPS = ['Sign in to the anchor', 'Fill in its form', 'Send the USDC', 'Paid out'];

export function Withdraw() {
  return (
    <WithAccount
      desk="seller"
      wantsMoney
      why="Use the account that received your advance."
      seal="/withdraw"
      steps={[
        'Use the account that received your advance.',
        'Sign in to the test anchor with that account.',
        'Fill in the anchor’s form. Invented details are fine.',
        'Send the USDC. The anchor reports the payout; no bank is contacted.',
      ]}
    >
      {(s, wallet, { usdc, refresh }) => (
        <Flow key={wallet.address} s={s} wallet={wallet} usdc={usdc} refresh={refresh} />
      )}
    </WithAccount>
  );
}

/** A withdrawal that has begun. The browser keeps it, so that a reload in the middle does not lose sight of money that was sent. */
interface Begun {
  account: string;
  at: number;
  token: string;
  id: string;
  url: string;
  amount: string;
  /** When the payment was sent. Without `paid` nobody has said yet whether it arrived. */
  sent?: number;
  paid?: string;
}
const KEPT = 'pledge.withdrawal';
const HALF_A_DAY = 43_200_000;
function begun(account: string): Begun | undefined {
  try {
    const last = JSON.parse(kept.get(KEPT) ?? 'null') as Begun | null;
    return last?.account === account && Date.now() - last.at < HALF_A_DAY ? last : undefined;
  } catch {
    return undefined;
  }
}

function Flow({ s, wallet, usdc, refresh }: { s: Session; wallet: Wallet; usdc?: bigint; refresh: () => void }) {
  const task = useTask();
  const [text, setText] = useState('2');
  const [open, setOpen] = useState(() => begun(wallet.address));
  const [state, setState] = useState<AnchorTransaction>();
  const [silent, setSilent] = useState(false);
  const sending = useRef(false);
  const units = parseAmount(text, 2);
  const allowed = units !== undefined && units >= 100n && units <= 1000n;
  const keep = (next: Begun | undefined) => {
    setOpen(next);
    if (next) kept.set(KEPT, JSON.stringify(next));
    else kept.remove(KEPT);
  };

  const ended = endedBadly(state);
  const over = ended !== undefined || state?.status === 'completed';
  const { token, id, paid } = open ?? {};
  useEffect(() => {
    if (!token || !id || over) return;
    const { now, again, stop } = asker(
      () => withdrawal(token, id),
      (answer) => {
        if ('data' in answer) setState(answer.data);
        setSilent('error' in answer);
      },
    );
    void now();
    const timer = setInterval(again, 3000);
    return () => {
      clearInterval(timer);
      stop();
    };
  }, [token, id, over]);

  const stage = stageOf(state);
  // The anchor has the money, even if no answer to the payment came back here. Once for each stage.
  useEffect(() => {
    refresh();
    if (stage >= 3) task.clear();
    // oxlint-disable-next-line react/exhaustive-deps
  }, [stage]);

  const begin = async () => {
    const wanted = amount(units!, 2);
    const token = await signIn(s.net, wallet);
    keep({
      account: wallet.address,
      at: Date.now(),
      token,
      ...(await startWithdrawal(token, wallet.address, wanted)),
      amount: wanted,
    });
  };
  const pay = async () => {
    if (sending.current || !state || !open) return;
    // The same withdrawal may be open in another tab, which has sent the money since.
    const last = begun(wallet.address);
    if (last?.id === open.id && (last.paid !== open.paid || last.sent !== open.sent)) return setOpen(last);
    sending.current = true;
    // Written down before it goes, because a page that is closed now never hears the answer.
    const sent = { ...open, sent: Date.now() };
    const submit: typeof relay = async (call) => {
      keep(sent);
      const answer = await relay(call);
      if (answer.unsent) keep(open);
      return answer;
    };
    try {
      const { hash } = await lookFirst(payAnchor(s.net, s.config.tokens.USDC, wallet, state, submit));
      keep({ ...sent, paid: hash });
    } catch (e) {
      // This one did not go. An earlier one, whose answer was lost, still may have.
      if (refusedBy(e)) keep(open);
      throw e;
    } finally {
      sending.current = false;
      // Also after a lost answer: then only the balance shows whether the money went.
      refresh();
    }
  };
  const again = () => {
    keep(undefined);
    setState(undefined);
    setSilent(false);
    task.clear();
  };
  const at = !open ? 0 : paid && stage < 3 ? 3 : Math.max(stage, 1);
  const asked = parseAmount(state?.amount_in ?? '', 7);
  const tooMuch = asked !== undefined && usdc !== undefined && asked > usdc;
  return (
    <section className="wrap mt-10">
      <div className="sheet grid gap-8 p-6 md:grid-cols-[16rem_1fr] md:p-8">
        <ol className="grid content-start gap-3">
          {STEPS.map((name, i) => (
            <li
              key={name}
              aria-current={i === at ? 'step' : undefined}
              className={i === at ? 'font-bold' : i < at ? 'text-ok' : 'text-ink-2'}
            >
              <span className="figure mr-2">{i + 1}</span>
              {name}
              {i < at && <span className="sr-only"> (done)</span>}
            </li>
          ))}
        </ol>
        <div className="grid max-w-xl content-start gap-5" aria-live="polite">
          {at === 0 && (
            <FieldRow>
              <label className="field basis-full">
                <span>Amount in USDC</span>
                <input
                  className="input figure w-60!"
                  inputMode="decimal"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
                <small className="text-ink-2">
                  The test anchor takes 1 to 10.{' '}
                  {usdc === undefined ? 'Reading what you have…' : `You have ${atMost(usdc)}.`}
                </small>
              </label>
              <AmountHint text={text} decimals={2} />
              <TaskButton
                task={task}
                name="begin"
                busyText="Signing in…"
                disabled={!allowed || usdc === undefined || usdc < units * 100_000n}
                onRun={begin}
              >
                Sign in and continue
              </TaskButton>
            </FieldRow>
          )}
          {at === 1 && open && (
            <>
              <p>
                You are signed in. The anchor asks for a few details in a window of its own: invented ones are fine.
                Type <strong>{open.amount}</strong> as the amount there too.
              </p>
              <div>
                <a
                  className="btn"
                  href={open.url}
                  target="anchor"
                  onClick={(e) => {
                    if (window.open(open.url, 'anchor', 'width=500,height=800')) e.preventDefault();
                  }}
                >
                  Open the anchor&rsquo;s form
                </a>
              </div>
            </>
          )}
          {at === 2 && state && (
            <>
              <p>
                The anchor is waiting for <strong>{state.amount_in} USDC</strong>.
                {tooMuch && ` You have ${atMost(usdc)}, so start again with a smaller amount.`}
              </p>
              {open?.sent && !task.busy && !task.error && (
                <Notice>
                  You sent this payment at {moment(new Date(open.sent).toISOString())}, and no answer came back to this
                  page. It may have gone all the same, so look at your balance before you send it again.
                </Notice>
              )}
              <div>
                <TaskButton task={task} name="pay" busyText="Sending…" disabled={tooMuch} onRun={pay}>
                  Send {state.amount_in} USDC{open?.sent && ' again'}
                </TaskButton>
              </div>
            </>
          )}
          {ended && (
            <Notice tone="bad">
              {ended}
              {state?.message && <> It says: &ldquo;{state.message}&rdquo;.</>}
            </Notice>
          )}
          {silent && !over && <Notice>The test anchor does not answer at the moment. This page keeps asking.</Notice>}
          {at === 3 && !ended && <p>The anchor is processing your payment. This takes up to a minute.</p>}
          {at === 4 && (
            <div>
              <Verdict ok>Completed</Verdict>
              <p className="mt-2">
                The test anchor took {state?.amount_in} USDC and reports a payout of{' '}
                {state?.amount_out ?? state?.amount_in}. The difference is its fee. A real anchor would have sent local
                money to your bank.
              </p>
            </div>
          )}
          {paid && (
            <p className="text-ink-2">
              Your payment: <Id value={paid} kind="tx" n={8} />
            </p>
          )}
          {task.error && <Notice tone="bad">{task.error}</Notice>}
          {over ? (
            <div>
              <button type="button" className="btn btn-line" onClick={again}>
                Withdraw again
              </button>
            </div>
          ) : (
            (at === 1 || at === 2) &&
            task.busy === undefined && (
              <div>
                <button type="button" className="link min-h-11" onClick={again}>
                  Start again
                </button>
              </div>
            )
          )}
        </div>
      </div>
    </section>
  );
}
