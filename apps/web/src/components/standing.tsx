'use client';
import { Level, fromHex, identifierHash, toHex } from '@pledge/sdk';
import Link from 'next/link';
import { useState } from 'react';
import { FieldRow, Id, Notice, TaskButton, useTask } from '@/components/ui';
import { amount, cost, moment } from '@/lib/format';
import { explainCover } from '@/lib/market';
import { get, useApi } from '@/lib/records';
import { isAddress, useSession } from '@/lib/session';
import { bps, points, rateBps, type RateRules } from '@/lib/cover-math';

/** As the passport contract keeps it. Counts are invoices. */
export interface History {
  financed: number;
  paid_by_due: number;
  paid_late: number;
  paid_time_unknown: number;
  overdue: number;
  late_now: number;
  disputed: number;
  closed_elsewhere: number;
  test_keys: number;
  first: string;
  last: string;
}
export interface Standing {
  passport: string;
  cover: string | null;
  /** False for a foreign or hidden buyer, whom nobody can look up. */
  buyer_named: boolean | null;
  buyer: History | null;
  seller: History | null;
  seen: { first: string; overdue: boolean; disputed: boolean; done: boolean } | null;
  /** `state` is 0 while open, 1 once claimed, 2 once ended without a claim, 3 once the buyer has paid a claim back. */
  held: { holder: string; covered: string; premium: string; rate_bps: number; state: number; paid_out: string } | null;
  quote: { covered: string; premium: string; rate_bps: number } | null;
  /** The number of the pool's error when it gives no quote. */
  refused: number | null;
  /** The service's last reading of this invoice; status -1 before the first. */
  kept: { status: number; at: string | null; tx: string | null } | null;
}

const ROWS: [keyof History, string][] = [
  ['financed', 'Financed'],
  ['paid_by_due', 'Paid by the date'],
  ['overdue', 'Seen overdue'],
  ['late_now', 'Still unpaid of these'],
  ['paid_late', 'Paid late'],
  ['disputed', 'Disputed'],
  ['paid_time_unknown', 'Paid, time unknown'],
  ['closed_elsewhere', 'Closed another way'],
];
/** The pool's error for a buyer with an overdue invoice that nobody has seen paid. */
const BUYER_LATE = 24;
const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}%`;

/** The buyer's and the seller's payment record, read from the passport contract, and what cover on this invoice costs. */
export function PaymentRecord({
  id,
  token,
  level,
  financed,
  owner,
  unseen,
}: {
  id: string;
  token: string | null;
  level: number;
  financed: boolean;
  owner: string | null;
  /** The register did not see the advance paid. */ unseen: boolean;
}) {
  const { session } = useSession();
  // Networks without a passport, such as a local one, have nothing to show.
  const { data, error } = useApi<Standing>(session?.config.passport ? `/api/records/${id}/standing` : undefined, 30);
  if (error && !data)
    return (
      <div className="mt-12">
        <Notice tone="bad">The payment record of this buyer and this seller did not load. {error}</Notice>
      </div>
    );
  if (!data?.buyer || !data.seller) return null;
  const { buyer, seller, kept, held } = data;
  // The pool insures USDC invoices only.
  const insurable = !!token && token === session?.config.tokens.USDC;
  const quote = insurable && !unseen ? data.quote : null;
  const refused = insurable && !held && data.refused === BUYER_LATE ? explainCover(BUYER_LATE)?.message : undefined;
  const symbol = 'USDC';
  // The pool pays only the financier who bought the cover, and only while they hold the invoice.
  const lapsed = held?.state === 0 && owner !== held.holder;
  const nothing = ROWS.every(([k]) => !buyer[k] && !seller[k]);
  return (
    <section className="mt-12" aria-labelledby="payment-record">
      <h3 id="payment-record" className="text-[1.4rem]">
        Payment record
      </h3>
      <p className="mt-2 max-w-[60ch] text-ink-2">
        What the passport contract has seen of this buyer and this seller on every financed invoice. Anyone can ask it
        to read an invoice; this service does so after each change and once an invoice passes its due date.
      </p>
      {nothing ? (
        <p className="mt-5 max-w-[60ch]">It has not read a financed invoice of either of them yet.</p>
      ) : (
        <div
          className="sheet scrolls mt-5 max-w-2xl overflow-x-auto"
          tabIndex={0}
          role="region"
          aria-label="Payment record of the buyer and the seller"
        >
          <table className="w-full text-left">
            <thead>
              <tr>
                {['', 'This buyer', 'This seller'].map((h) => (
                  <th key={h} scope="col" className="head border-b border-rule px-4 py-3">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="rows">
              {ROWS.map(([k, label]) => (
                <tr key={k}>
                  <th scope="row" className="px-4 py-2.5 font-normal">
                    {label}
                  </th>
                  <td className="figure px-4 py-2.5">{buyer[k]}</td>
                  <td className="figure px-4 py-2.5">{seller[k]}</td>
                </tr>
              ))}
              <tr>
                <th scope="row" className="px-4 py-2.5 font-normal text-ink-2">
                  Of these, signed with a TEST key
                </th>
                <td className="figure px-4 py-2.5 text-ink-2">{buyer.test_keys}</td>
                <td className="figure px-4 py-2.5 text-ink-2">{seller.test_keys}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-[0.95rem] text-ink-2">
        {!financed ? (
          <>Nobody has financed this invoice, so the passport has not read it.</>
        ) : kept?.at && kept.tx ? (
          <>
            Last read {moment(kept.at)}, in <Id value={kept.tx} kind="tx" />.
          </>
        ) : level === Level.Unverified ? (
          'This invoice is not read: the passport refuses one that only its seller vouches for.'
        ) : (
          'This invoice has not been read yet. The service reads the newest invoices first, a few every five minutes, and leaves out the load tests.'
        )}{' '}
        Passport <Id value={data.passport} kind="address" />.
      </p>
      {data.buyer_named === false && (
        <p className="mt-3 max-w-[60ch] text-[0.95rem] text-ink-2">
          Nobody can look this buyer up: it is foreign, or the seller hid it. Its record stays empty, and cover on it
          costs the pool&rsquo;s highest rate.
        </p>
      )}
      {(held || quote || refused) && (
        <dl className="mt-6 border-t-2 border-ink">
          {held && (
            <div className="grid grid-cols-[8rem_1fr] items-baseline gap-6 border-b border-rule py-3">
              <dt className="text-ink-2">
                {lapsed ? 'Cover ended' : ['Covered', 'Claimed', 'Cover ended', 'Claimed, then repaid'][held.state]}
              </dt>
              <dd>
                {held.state === 1 || held.state === 3 ? (
                  <>
                    The pool paid {amount(held.paid_out)} {symbol} to <Id value={held.holder} kind="address" /> and took
                    the invoice over.{held.state === 3 && ' The buyer has since paid it.'}
                  </>
                ) : (
                  <>
                    Up to {amount(held.covered)} {symbol}, bought for {cost(held.premium)} {symbol} (
                    {pct(held.rate_bps)}) by <Id value={held.holder} kind="address" />
                    {held.state === 2
                      ? '. The invoice was paid or closed, changed hands, or nobody claimed in time.'
                      : lapsed
                        ? '. It ended when the invoice changed hands.'
                        : '.'}
                  </>
                )}
              </dd>
            </div>
          )}
          {!held && quote && (
            <div className="grid grid-cols-[8rem_1fr] items-baseline gap-6 border-b border-rule py-3">
              <dt className="text-ink-2">Cover now</dt>
              <dd>
                Up to {amount(quote.covered)} {symbol} for {cost(quote.premium)} {symbol}, a rate of{' '}
                {pct(quote.rate_bps)}
                {data.buyer_named === false ? '' : ' set by this buyer’s record'}.{' '}
                <Link className="link" href="/market#cover">
                  How cover works
                </Link>
              </dd>
            </div>
          )}
          {refused && (
            <div className="grid grid-cols-[8rem_1fr] items-baseline gap-6 border-b border-rule py-3">
              <dt className="text-ink-2">No cover now</dt>
              <dd>
                {refused}{' '}
                <Link className="link" href="/market#cover">
                  How cover works
                </Link>
              </dd>
            </div>
          )}
        </dl>
      )}
    </section>
  );
}

interface Party {
  seller: History | null;
  buyer: { ref: string; via: 'account' | 'tax number' | 'reference'; history: History | null }[];
}
const GSTIN = /^[0-9]{2}[A-Z0-9]{10}[1-9A-Z]Z[0-9A-Z]$/;

/** Looks up one party's record. A tax number is hashed here, in the browser, as the register stores it; only the hash is sent. */
export function PartyLookup() {
  const { session } = useSession();
  const [text, setText] = useState('');
  const task = useTask();
  const [found, setFound] = useState<{ asked: string; party: Party }>();
  if (!session?.config.passport) return null;
  const look = async () => {
    setFound(undefined);
    const t = text.replace(/\s/g, '');
    const gstin = GSTIN.test(t.toUpperCase());
    // Whatever else was typed may be a tax number with a mistake in it, and those are not sent as they are.
    if (!gstin && !isAddress(t) && !/^[0-9a-f]{64}$/i.test(t))
      throw new Error(
        'This is not a GSTIN, an account or a reference, so nothing was sent. A GSTIN has 15 characters, an account 56 and a reference 64.',
      );
    const id = gstin ? toHex(identifierHash(fromHex(session.config.id_salt), t.toUpperCase())) : t;
    setFound({ asked: t, party: await get<Party>(`/api/passport/of/${encodeURIComponent(id)}`) });
  };
  const columns: [string, History][] = found
    ? [
        ...(found.party.seller ? [['As a seller', found.party.seller] as [string, History]] : []),
        ...found.party.buyer
          .filter((b) => b.history)
          .map((b): [string, History] => [
            b.via === 'account'
              ? 'As a buyer, confirming itself'
              : b.via === 'tax number'
                ? `As a buyer, by tax number ${b.ref.slice(0, 6)}…`
                : 'As a buyer',
            b.history!,
          ]),
      ]
    : [];
  return (
    <section className="mt-16" aria-labelledby="party">
      <h2 id="party">Check a buyer or a seller</h2>
      <p className="mt-3 max-w-[64ch] text-ink-2">
        Their payment record on financed invoices, as the passport contract counted it. Enter an Indian GSTIN, an
        account, or a buyer reference. A GSTIN is hashed in your browser, as the register stores it; only the hash is
        sent.
      </p>
      <FieldRow className="mt-5">
        <label className="field grow">
          <span>GSTIN, account or reference</span>
          <input
            className="input mono text-[0.85rem]!"
            value={text}
            onChange={(e) => setText(e.target.value)}
            spellCheck={false}
          />
        </label>
        <TaskButton
          task={task}
          name="look"
          busyText="Reading the record…"
          className="btn btn-line"
          disabled={!text.trim()}
          onRun={look}
        >
          Check the record
        </TaskButton>
      </FieldRow>
      {task.error && (
        <div className="mt-4">
          <Notice tone="bad">{task.error}</Notice>
        </div>
      )}
      {found && (
        <p className="mt-5" role="status">
          The record of <span className="mono wrap-anywhere">{found.asked}</span>
        </p>
      )}
      {found && columns.length > 0 && (
        <div
          className="sheet scrolls mt-3 max-w-3xl overflow-x-auto"
          tabIndex={0}
          role="region"
          aria-label={`Payment record of ${found.asked}`}
        >
          <table className="w-full text-left">
            <thead>
              <tr>
                <th scope="col" className="head border-b border-rule px-4 py-3">
                  <span className="sr-only">Count</span>
                </th>
                {columns.map(([name]) => (
                  <th key={name} scope="col" className="head border-b border-rule px-4 py-3">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="rows">
              {ROWS.map(([k, label]) => (
                <tr key={k}>
                  <th scope="row" className="px-4 py-2.5 font-normal">
                    {label}
                  </th>
                  {columns.map(([name, h]) => (
                    <td key={name} className="figure px-4 py-2.5">
                      {h[k]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {found && columns.every(([, h]) => h.financed === 0) && (
        <p className="mt-3" role="status">
          No financed invoice of theirs has been read yet.
        </p>
      )}
    </section>
  );
}

/** A buyer's own record, and what it does to the rate a cover pool charges on their next invoice. */
export function OwnRecord({ address, rules }: { address: string; rules: RateRules }) {
  const { session } = useSession();
  const { data, error } = useApi<Party>(session?.config.passport ? `/api/passport/of/${address}` : undefined, 30);
  if (error && !data)
    return (
      <div className="wrap mt-16">
        <Notice tone="bad">Your payment record did not load. {error}</Notice>
      </div>
    );
  if (!data) return null;
  const mine = data.buyer.filter((b) => b.history && b.history.financed > 0);
  const sum = (k: keyof History) => mine.reduce((a, b) => a + Number(b.history![k]), 0);
  // The pool knows a buyer by one reference, and never adds up two.
  const rates = [
    ...new Set(mine.map(({ history: h }) => (Number(h!.late_now) > 0 ? 'No cover' : bps(rateBps(rules, h!))))),
  ];
  return (
    <section className="wrap mt-16" aria-labelledby="own-record">
      <h2 id="own-record">Your payment record</h2>
      <p className="mt-3 max-w-[64ch] text-ink-2">
        What the passport contract has counted on invoices that name you and were financed. Each one paid by its due
        date takes {points(rules.on_time_credit_bps)} off the rate the cover pool charges your suppliers&rsquo;
        financiers; each one seen unpaid after its date adds {points(rules.late_charge_bps)}. While one is still unpaid,
        the pool sells no cover on you at all.
      </p>
      {mine.length === 0 ? (
        <p className="mt-4" role="status">
          No financed invoice of yours has been read yet, so a financier insuring one pays the rate for a new buyer,{' '}
          {bps(rules.base_rate_bps)}.
        </p>
      ) : (
        <div role="status">
          <dl className="mt-5 grid max-w-3xl grid-cols-2 border-t-2 border-ink sm:grid-cols-4">
            {(
              [
                ['Financed', sum('financed')],
                ['Paid by the date', sum('paid_by_due')],
                ['Seen overdue', sum('overdue')],
                ['Cover rate now', rates.join(' or ')],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="border-b border-rule py-3 pr-4">
                <dt className="text-[0.9rem] text-ink-2">{k}</dt>
                <dd className="figure text-[1.6rem]">{v}</dd>
              </div>
            ))}
          </dl>
          {rates.length > 1 && (
            <p className="mt-3 max-w-[64ch] text-ink-2">
              Your invoices name you in {mine.length} ways, by this account and by tax number. The pool counts each on
              its own, so the rate depends on which one an invoice names.
            </p>
          )}
        </div>
      )}
      <p className="mt-4">
        <Link className="link" href="/market#price">
          How the rate is worked out
        </Link>
      </p>
    </section>
  );
}
