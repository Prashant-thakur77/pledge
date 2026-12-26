'use client';
import type { Wallet } from '@pledge/wallet';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { AmountHint, FieldRow, Mock, Notice, TaskButton, TaskError, useTask } from '@/components/ui';
import { amount, atMost, cost, day, moment, parseAmount, short } from '@/lib/format';
import { pause } from '@/lib/recover';
import { askForOffer } from '@/lib/post';
import type { Row } from '@/lib/records';
import { type Session, explain, refusedBy } from '@/lib/session';
import { readAgain, useUntilAnswered } from '@/lib/until';
import { address, bytes32, call, explainCover, i128, putIn, read, takeOut } from '@/lib/market';

/** `state` is 0 while open, 1 once claimed, 2 once ended without a claim, 3 once the buyer has paid a claim back. */
interface Cover {
  holder: string;
  covered: bigint;
  premium: bigint;
  rate_bps: number;
  due: bigint;
  state: number;
}
interface Quote {
  covered: bigint;
  premium: bigint;
  rate_bps: number;
}
const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}%`;
const LEDGER_LAG = 20;
/** Five USDC. */
const FIVE = 50_000_000n;

/** Explains cover, and has the demo seller offer an invoice that falls due in minutes, so a claim can be tried. */
export function TryCover({
  s,
  taken,
  reload,
}: {
  s: Session;
  /** The invoice this account took last. */ taken?: string;
  reload: () => void;
}) {
  const task = useTask();
  const [made, setMade] = useState<{ key: string; due: number }>();
  // For good: after the next purchase it is still not on offer.
  useEffect(() => {
    if (taken) setMade((last) => (last?.key === taken ? undefined : last));
  }, [taken]);
  return (
    <div className="mt-4 max-w-[62ch]">
      <p className="text-ink-2">
        You can insure an invoice you hold against the buyer not paying. The{' '}
        <Link className="link" href="/market#cover">
          cover pool
        </Link>{' '}
        prices it from the buyer&rsquo;s payment record on the ledger. If the buyer has not paid a minute after the due
        date, claim: the pool pays you and takes the invoice over.
      </p>
      {s.config.demo && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <TaskButton
            task={task}
            name="soon"
            busyText="The demo seller is registering one…"
            className="btn btn-line"
            onRun={async () => {
              setMade(undefined);
              const { key, due } = await askForOffer({ soon: true });
              reload();
              if (key && due) setMade({ key, due });
            }}
          >
            Get an invoice due in 3 minutes, to try a claim
          </TaskButton>
          <Mock />
        </div>
      )}
      {made && made.key !== taken && (
        <p className="mt-2" role="status">
          Invoice{' '}
          <Link className="link mono" href={`/explorer?key=${made.key}`}>
            {short(made.key, 8)}
          </Link>{' '}
          {made.due * 1000 > Date.now()
            ? 'is on offer above. Take it, insure it here, and claim once it is overdue.'
            : 'fell due before you took it, so its offer is over. Get another one to try a claim.'}
        </p>
      )}
      <TaskError task={task} className="mt-2" />
    </div>
  );
}

export type Covered = (message: string, /** True if the pool holds the invoice now. */ claimed?: boolean) => void;

/** Insure an invoice this account holds, or claim on its cover once the buyer is late. */
export function CoverActions({
  s,
  wallet,
  row,
  unseen,
  insured,
  done,
}: {
  s: Session;
  wallet: Wallet;
  row: Row;
  /** The register did not see the advance paid. */ unseen: boolean;
  /** Told whether this account has open cover on the invoice. */ insured: (open: boolean) => void;
  done: Covered;
}) {
  const pool = s.config.cover!;
  const task = useTask();
  const [state, setState] = useState<{
    cover?: Cover;
    quote?: Quote;
    refused?: string;
    wait: number;
    open: number;
    closing: number;
  }>();
  const [now, setNow] = useState(() => Date.now() / 1000);
  const load = useCallback(async () => {
    const key = [bytes32(row.key)];
    const [cover, quote, rules] = await Promise.all([
      read<Cover | undefined>(s, pool, 'cover', key),
      read<Quote>(s, pool, 'quote', key, explainCover).then(
        (quote) => ({ quote, refused: undefined }),
        (e: unknown) => {
          // Only the pool can refuse cover. A network that does not answer has said nothing about this invoice.
          if (!refusedBy(e)) throw e;
          return { quote: undefined, refused: explain(e) };
        },
      ),
      read<{ wait: bigint; claim_window: bigint; closing: bigint }>(s, pool, 'rules'),
    ]);
    setState({
      cover: cover ?? undefined,
      ...quote,
      wait: Number(rules.wait),
      open: Number(rules.claim_window),
      closing: Number(rules.closing),
    });
  }, [s, pool, row.key]);
  const silent = useUntilAnswered(load);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, []);
  const held = state?.cover?.holder === wallet.address && state.cover.state === 0;
  useEffect(() => insured(held), [insured, held]);
  const { clear } = task;
  const stage = state?.cover && `${state.cover.holder} ${state.cover.state}`;
  // A step whose answer was lost has gone through after all.
  useEffect(clear, [clear, stage]);
  if (!state)
    return silent ? (
      <p className="text-[0.95rem] text-ink-2">The cover pool does not answer at the moment. This page keeps asking.</p>
    ) : null;
  const { cover, quote, refused, wait, open, closing } = state;
  const me = address(wallet.address);
  const later = () => setTimeout(() => void load().catch(() => undefined), 6_000);
  /** Shows at once what the step did, and asks the pool a little later: its server may be a ledger behind. Without an answer the step may have gone through too, and only the pool can say. */
  const step = (work: () => Promise<Cover>) => async () => {
    try {
      const cover = await work();
      setState((now) => now && { ...now, cover });
    } finally {
      later();
    }
  };

  if (cover && held) {
    // Ledger time trails this clock by a few seconds, and the contract goes by ledger time.
    const opens = Number(cover.due) + wait + LEDGER_LAG;
    const left = Math.ceil(opens - now);
    return (
      <div className="grid gap-2">
        <p className="text-[0.95rem]">
          Insured: the pool pays up to <strong className="figure">{amount(cover.covered)} USDC</strong> if the buyer
          does not pay. You paid {cost(cover.premium)} USDC ({pct(cover.rate_bps)}).
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <TaskButton
            task={task}
            name="claim"
            busyText="Claiming…"
            className="btn btn-small"
            disabled={left > 0}
            onRun={step(async () => {
              const key = bytes32(row.key);
              const paid = await call<bigint>(s, wallet, pool, 'claim', [me, key], explainCover).then(
                ({ value }) => `${amount(value)} USDC`,
                async (e: unknown) => {
                  // This try or an earlier one may have gone through, and only its answer was lost.
                  for (const wait of refusedBy(e) ? [0] : [0, 6_000]) {
                    await pause(wait);
                    const now = await read<Cover | undefined>(s, pool, 'cover', [key]).catch(() => undefined);
                    if (now?.state === 1 && now.holder === wallet.address) return 'The money';
                  }
                  throw e;
                },
              );
              done(
                `Claimed. ${paid} came to your account, and the pool now holds the invoice. If the buyer pays late, the money goes to the pool.`,
                true,
              );
              return { ...cover, state: 1 };
            })}
          >
            Claim the cover
          </TaskButton>
          {/* Read out once, when a claim opens, and not at every second. */}
          <span className="sr-only" role="status">
            {left <= 0 && 'You can claim the cover now.'}
          </span>
          <span className="text-ink-2">
            {left > 0
              ? `A claim opens ${left > 86_400 ? `on ${day(opens)}` : left > 7200 ? `in ${Math.ceil(left / 3600)} hours` : left > 120 ? `in ${Math.ceil(left / 60)} minutes` : `in ${left} seconds`}, if the buyer has not paid.`
              : `The buyer is late. You can claim until ${moment(new Date((opens + open) * 1000).toISOString())}.`}
          </span>
        </div>
        <TaskError task={task} />
      </div>
    );
  }
  if (cover?.state === 0)
    return (
      <div className="grid gap-2">
        <p className="text-[0.95rem]">
          The holder before you insured this invoice, and that cover has been worth nothing since they handed it over.
          End it, and you can buy your own.
        </p>
        <div>
          <TaskButton
            task={task}
            name="end"
            busyText="Ending it…"
            className="btn btn-line btn-small"
            onRun={step(async () => {
              await call(s, wallet, pool, 'end', [bytes32(row.key)], explainCover);
              return { ...cover, state: 2 };
            })}
          >
            End the old cover
          </TaskButton>
        </div>
        <TaskError task={task} />
      </div>
    );
  // Cover that ended without a claim may be bought again.
  if (cover && cover.state !== 2) return null;
  if (unseen)
    return (
      <p className="text-[0.95rem] text-ink-2">
        No cover on this one. The pool insures an advance, and the register did not see this one paid.
      </p>
    );
  // The quote does not look at the date. The sale does.
  if (row.due && now + closing >= row.due)
    return <p className="text-[0.95rem] text-ink-2">No cover on this one. {explainCover(7)?.message}</p>;
  if (!quote) return refused ? <p className="text-[0.95rem] text-ink-2">No cover on this one. {refused}</p> : null;
  return (
    <div className="grid gap-2">
      <p className="text-[0.95rem]">
        Insure it: the pool pays up to <strong className="figure">{amount(quote.covered)} USDC</strong> of your advance
        if the buyer does not pay, for <strong className="figure">{cost(quote.premium)} USDC</strong> now, a rate of{' '}
        {pct(quote.rate_bps)} set by this buyer&rsquo;s record.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <TaskButton
          task={task}
          name="insure"
          busyText="Insuring…"
          className="btn btn-line"
          onRun={step(async () => {
            await call(s, wallet, pool, 'buy', [me, bytes32(row.key), i128(quote.premium)], explainCover);
            done(`Insured for ${cost(quote.premium)} USDC.`);
            return { ...quote, holder: wallet.address, due: BigInt(row.due!), state: 0 };
          })}
        >
          Insure it
        </TaskButton>
      </div>
      <TaskError task={task} />
    </div>
  );
}

/** Put money into the cover pool, which earns its premiums and pays its claims, and take out what is not set aside. */
export function Underwrite({
  s,
  wallet,
  usdc,
  done,
}: {
  s: Session;
  wallet: Wallet;
  usdc: bigint | undefined;
  done: () => void;
}) {
  const pool = s.config.cover!;
  const task = useTask();
  const [text, setText] = useState('');
  const [notice, setNotice] = useState<string>();
  const [state, setState] = useState<{
    cash: bigint;
    reserved: bigint;
    worth: bigint;
    free: bigint;
    freeUsdc: bigint;
  }>();
  const units = parseAmount(text, 7);
  const load = useCallback(async () => {
    const me = address(wallet.address);
    const [cash, reserved, shares, free] = await Promise.all([
      read<bigint>(s, pool, 'total_assets'),
      read<bigint>(s, pool, 'reserved'),
      read<bigint>(s, pool, 'balance', [me]),
      read<bigint>(s, pool, 'max_redeem', [me]),
    ]);
    const value = (n: bigint) => (n > 0n ? read<bigint>(s, pool, 'convert_to_assets', [i128(n)]) : Promise.resolve(0n));
    const [worth, freeUsdc] = await Promise.all([value(shares), value(free)]);
    setState({ cash, reserved, worth, free, freeUsdc });
  }, [s, pool, wallet.address]);
  const silent = useUntilAnswered(load);
  /** Moves money and says what came of it. It may have moved although no answer came back, so the figures are read again either way. */
  const move = (work: () => Promise<string>) => async () => {
    setNotice(undefined);
    try {
      setNotice(await work());
      setText('');
    } finally {
      done();
      readAgain(load);
    }
  };
  return (
    <section className="wrap mt-16" aria-labelledby="underwrite">
      <h2 id="underwrite">Underwrite cover</h2>
      <p className="mt-3 max-w-[62ch] text-ink-2">
        The cover pool&rsquo;s money comes from underwriters. Premiums add to it and claims take from it, and each
        underwriter holds a share. Money set aside for open cover stays in until that cover ends.
      </p>
      {notice && (
        <div className="mt-5">
          <Notice tone="good">{notice}</Notice>
        </div>
      )}
      {!state && silent && (
        <p className="mt-6 text-ink-2">The cover pool does not answer at the moment. This page keeps asking.</p>
      )}
      {state && (
        <dl className="mt-6 grid max-w-2xl gap-x-8 gap-y-3 border-t-2 border-ink pt-4 sm:grid-cols-2">
          <div>
            <dt className="head">In the pool</dt>
            <dd className="figure text-[1.1rem]">{amount(state.cash)} USDC</dd>
          </div>
          <div>
            <dt className="head">Set aside for open cover</dt>
            <dd className="figure text-[1.1rem]">{amount(state.reserved)} USDC</dd>
          </div>
          <div>
            <dt className="head">Your share is worth</dt>
            <dd className="figure text-[1.1rem]">{amount(state.worth)} USDC</dd>
          </div>
          <div>
            <dt className="head">You can take out now</dt>
            <dd className="figure text-[1.1rem]">{atMost(state.freeUsdc)} USDC</dd>
          </div>
        </dl>
      )}
      <FieldRow className="mt-5">
        <label className="field">
          <span>Amount in USDC</span>
          <input
            className="input figure w-32!"
            inputMode="decimal"
            value={text}
            placeholder={atMost(usdc !== undefined && usdc < FIVE ? usdc : FIVE)}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <TaskButton
          task={task}
          name="deposit"
          busyText="Putting it in…"
          className="btn btn-line"
          disabled={!units || (usdc !== undefined && units > usdc)}
          onRun={move(async () => {
            await putIn(s, wallet, pool, units!, explainCover);
            return `Put ${amount(units!)} USDC into the cover pool.`;
          })}
        >
          Put it in
        </TaskButton>
        {state && state.free > 0n && (
          <TaskButton
            task={task}
            name="redeem"
            busyText="Taking it out…"
            className="btn btn-small"
            onRun={move(
              async () => `Took out ${amount(await takeOut(s, wallet, pool, state.free, explainCover))} USDC.`,
            )}
          >
            Take out what is free
          </TaskButton>
        )}
        <AmountHint text={text} decimals={7} most={usdc} />
      </FieldRow>
      <TaskError task={task} className="mt-3" />
    </section>
  );
}
