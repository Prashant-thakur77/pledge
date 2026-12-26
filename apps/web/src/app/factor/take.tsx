'use client';
import { Status, fromHex } from '@pledge/sdk';
import type { Wallet } from '@pledge/wallet';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { SimilarInvoices } from '@/components/similar';
import { AmountHint, FieldRow, Id, Mock, TaskButton, TaskError, useTask } from '@/components/ui';
import { amount, atMost, day, money, parseAmount, tidy } from '@/lib/format';
import type { Terms } from '@/lib/offers';
import { useQuote } from '@/lib/quote';
import { type Row, type Similar, get, isHeld, isLate } from '@/lib/records';
import { onceMore, saleTo } from '@/lib/play';
import { type Stay, useStaying } from '@/lib/stay';
import { type Session, act } from '@/lib/session';
import type { Receipt } from '@/lib/contract';
import { ByBank } from './bank';
import { BuyerSeen } from './seen';

/** The register's own rules, asked once for all lines of the desk. */
const rules = new WeakMap<Session, Promise<{ advance_bps: number }>>();
function rulesOf(s: Session) {
  const asked = rules.get(s) ?? s.registry.config().then(({ result }) => result);
  rules.set(s, asked);
  asked.catch(() => rules.delete(s));
  return asked;
}

/** The exchange rate behind a debt: units of the invoice's currency for one USDC. */
const perUsdc = (face: string, owed: bigint) => (Number(face) / 100 / (Number(owed) / 1e7)).toFixed(2);
/** A hundredth of a USDC. */
const CENT = 100_000n;
const exact = (units: bigint) => amount(units, 7, units % CENT ? 7 : 2);
const percentOver = (more: bigint, less: bigint) => `${((Number(more - less) / Number(less)) * 100).toFixed(1)}%`;

export function Take({
  s,
  wallet,
  row,
  stay,
  usdc,
  minLevel,
  named,
  terms,
  reload,
  done,
}: {
  s: Session;
  wallet: Wallet;
  row: Row;
  stay: Stay;
  /** Undefined until the network has answered. */
  usdc: bigint | undefined;
  minLevel: number;
  named: boolean;
  terms?: Terms;
  reload: () => Promise<void>;
  done: (text: string, hash: string, advance: string) => void;
}) {
  const task = useTask();
  const bank = useTask();
  const failed = task.error ? task : bank;
  useStaying(stay, row.key, !!(task.busy || bank.busy || failed.error));
  const { most: quote, error: noQuote, again } = useQuote(s, row.key);
  const [bps, setBps] = useState<number>();
  /** What the buyer will owe whoever takes the invoice now. */
  const owed = quote && bps ? (quote * 10_000n) / BigInt(bps) : undefined;
  const [text, setText] = useState('');
  const [exposure, setExposure] = useState<string>();
  // Undefined until the service answered, false if it did not.
  const [similar, setSimilar] = useState<Similar[] | false>();
  const token = s.config.tokens.USDC;
  /** The least that the seller accepts, if that is worth a sentence. The demo seller takes anything. */
  const least = terms?.least && terms.least >= CENT ? terms.least : undefined;
  useEffect(() => {
    if (quote === undefined) return;
    const start = least && least <= quote && tidy(quote) < least ? quote : tidy(quote);
    // Never over an amount that somebody has already typed.
    setText((typed) => typed || exact(start).replace(/,/g, ''));
  }, [quote, least]);
  useEffect(() => {
    rulesOf(s).then(
      (rules) => setBps(rules.advance_bps),
      () => undefined,
    );
  }, [s]);
  useEffect(() => {
    get<{ exposure: Record<string, string> }>(`/api/seller/${row.seller}/exposure`).then(
      ({ exposure: e }) =>
        setExposure(
          Object.entries(e)
            .filter(([, v]) => v !== '0')
            .map(([c, v]) => money(v, c))
            .join(', ') || 'none',
        ),
      () => undefined,
    );
    get<{ similar: Similar[] }>(`/api/records/${row.key}`).then(
      (d) => setSimilar(d.similar ?? []),
      () => setSimilar(false),
    );
  }, [row.key, row.seller]);
  const advance = parseAmount(text, 7);
  const tooLittle = !!advance && !!least && advance < least;
  const days = row.due ? Math.ceil(row.due / 86_400 - Date.now() / 86_400_000) : 0;
  const take = (units: bigint | undefined) => async () => {
    const key = fromHex(row.key);
    const { value, hash } = await onceMore(
      2,
      () => saleTo(s, key, wallet.address),
      () =>
        act<Receipt>(s, wallet, 'pledge', { factor: wallet.address, key, advance: units, token, min_level: minLevel }),
    );
    done(
      `Yours. ${atMost(value.advance)} USDC went to the seller, and the buyer now owes you ${amount(value.owed)} USDC.`,
      hash,
      String(value.advance),
    );
  };
  const over = terms !== undefined && terms.until <= Date.now();
  if ((over || row.status !== Status.Registered) && row.owner !== wallet.address && !task.busy && !bank.busy)
    return (
      <div className="grid gap-1">
        <TaskError task={failed} />
        <p className="text-[0.95rem]">
          {isHeld(row)
            ? 'Another financier holds this invoice now.'
            : row.status === Status.Registered
              ? 'The time for this offer is over. The seller can offer the invoice again.'
              : 'This invoice is no longer on offer.'}
        </p>
      </div>
    );
  return (
    <div className="grid gap-3">
      {similar === false ? (
        <p role="alert" className="text-[0.95rem] text-red">
          Nobody could check now whether another invoice stands for the same sale. Reload the page before you pay.
        </p>
      ) : (
        similar && <SimilarInvoices list={similar} />
      )}
      <p className="text-[0.95rem]">
        Seller <Id value={row.seller} kind="address" />, with other unproven debts here:{' '}
        <strong>{exposure ?? '…'}</strong>. <BuyerSeen s={s} buyer={row.buyer_ref} />
      </p>
      <p className="text-[0.95rem]">
        Largest advance today:{' '}
        {noQuote ? (
          <span className="text-red">
            {noQuote}{' '}
            <button type="button" className="link" onClick={again}>
              Ask for it again
            </button>
          </span>
        ) : (
          <strong className="figure">{quote ? `${atMost(quote)} USDC` : '…'}</strong>
        )}
        {quote && owed && bps && (
          <>
            , {bps / 100}% of the invoice
            {row.currency !== 'USD' && (
              <>
                {' '}
                at {perUsdc(row.face, owed)} {row.currency} for 1 USDC
                {row.currency === 'INR' && (
                  <>
                    {' '}
                    <Mock>MOCK rate</Mock>
                  </>
                )}
              </>
            )}
          </>
        )}
        .
      </p>
      <FieldRow>
        <label className="field">
          <span>Advance in USDC</span>
          <input
            className="input figure w-44!"
            inputMode="decimal"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <TaskButton
          task={task}
          name="take"
          busyText="Taking it…"
          disabled={!advance || tooLittle || usdc === 0n}
          onRun={take(advance)}
        >
          Take it and pay
        </TaskButton>
        <TaskButton
          task={task}
          name="twice"
          busyText="Asking the contract…"
          className="link flex min-h-11 items-center gap-2"
          disabled={!quote}
          onRun={take(quote && quote * 2n)}
        >
          Try twice the amount
        </TaskButton>
        <AmountHint text={text} decimals={7} />
      </FieldRow>
      {least && (tooLittle || (quote !== undefined && least > quote)) && (
        <p className="text-[0.95rem] text-red">
          The seller accepts no less than {exact(least)} USDC.
          {quote !== undefined &&
            least > quote &&
            ' That is more than the largest advance today, because the exchange rate has moved. The seller can offer the invoice again.'}
        </p>
      )}
      {isLate(row) && (
        <p className="text-[0.95rem] text-red">
          This fell due on {day(row.due!)}. Ask the buyer whether they have paid the seller before you take it.
        </p>
      )}
      {advance && owed && advance <= owed && (
        <p className="text-[0.95rem]">
          You pay <strong className="figure">{atMost(advance)} USDC</strong>, and the buyer owes you{' '}
          <strong className="figure">{amount(owed)} USDC</strong>
          {days > 0 && row.due ? (
            <>
              {' '}
              on {day(row.due)}: {percentOver(owed, advance)} more, in {days} {days === 1 ? 'day' : 'days'}
            </>
          ) : (
            `: ${percentOver(owed, advance)} more`
          )}
          . A real lender would give most of that difference back to the seller,{' '}
          <Link className="link" href="/twice">
            as this example app does
          </Link>
          .
        </p>
      )}
      <details>
        <summary className="link min-h-11 w-fit cursor-pointer content-center">
          Before you pay: what the contract cannot tell you
        </summary>
        <ul className="mt-1 grid max-w-[68ch] list-disc gap-1.5 pl-5 text-[0.95rem]">
          <li>Whether the sale happened. The government signs what the seller reports, so ask the buyer.</li>
          <li>
            Whether the seller cancelled it at the government&rsquo;s portal on the first day. Its QR code stays valid.
            Ask the seller to show it to you there.
          </li>
          <li>
            Whether this buyer pays on time. See{' '}
            <Link className="link" href={`/explorer?key=${row.key}#payment-record`}>
              what the ledger has seen of this buyer
            </Link>
            .
          </li>
        </ul>
      </details>
      <ByBank
        s={s}
        wallet={wallet}
        row={row}
        task={bank}
        named={named}
        advance={tooLittle ? undefined : advance}
        owed={owed}
        minLevel={minLevel}
        reload={reload}
        done={done}
      />
      {usdc === 0n && (
        <p className="text-[0.95rem] text-ink-2">
          You have no test USDC yet. If it does not come in a few seconds, ask for it at the top of the page.
        </p>
      )}
      <TaskError task={task} />
    </div>
  );
}

export function Again({
  s,
  wallet,
  row,
  text = 'Finance it anyway',
}: {
  s: Session;
  wallet: Wallet;
  row: Row;
  text?: string;
}) {
  const task = useTask();
  return (
    <div className="flex flex-wrap items-center gap-4">
      <TaskButton
        task={task}
        name="again"
        busyText="Asking the contract…"
        className="btn btn-line btn-small"
        onRun={async () => {
          await act(s, wallet, 'pledge', {
            factor: wallet.address,
            key: fromHex(row.key),
            advance: BigInt(row.advance),
            token: row.token,
            min_level: 0,
          });
        }}
      >
        {text}
      </TaskButton>
      <TaskError task={task} className="font-medium" />
    </div>
  );
}
