'use client';
// A notice of assignment to print. The facts come from the contract, the names
// from the person who writes it, and those never leave the page.
import { Jurisdiction, Status, fromHex, indiaKey, parseChave, toHex } from '@pledge/sdk';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { Mock, Notice, Spinner, TaskError, useTask } from '@/components/ui';
import type { InvoiceRecord } from '@/lib/contract';
import { amount, day, money } from '@/lib/format';
import { qrPicture } from '@/lib/qr-write';
import { type Row, type TimelineEvent, get } from '@/lib/records';
import { type Session, byBank, useSession } from '@/lib/session';
import { useUntilAnswered } from '@/lib/until';

const FIELDS = [
  ['buyer', 'The buyer’s name'],
  ['seller', 'The seller’s name'],
  ['number', 'Invoice number'],
  ['date', 'Invoice date'],
  ['me', 'Your name or company'],
  ['reach', 'Your phone or email'],
] as const;
type Names = Partial<Record<(typeof FIELDS)[number][0] | 'id' | 'bank', string>>;

/** What each tax authority calls the number that a record's key is made from. */
const NUMBERS: Record<number, string> = { [Jurisdiction.India]: 'IRN', [Jurisdiction.Brazil]: 'Access key' };
const madeFrom = (country: number, id: string): string | undefined => {
  try {
    return toHex(country === Jurisdiction.India ? indiaKey(id.trim().toLowerCase()) : parseChave(id).key);
  } catch {
    return undefined;
  }
};

export function Letter() {
  const { session, error } = useSession();
  const key = (useSearchParams().get('key') ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(key)) {
    return (
      <div className="wrap">
        <Notice>
          Open this page from an invoice you hold, on the{' '}
          <Link className="link" href="/factor">
            financier desk
          </Link>
          .
        </Notice>
      </div>
    );
  }
  if (error)
    return (
      <div className="wrap">
        <Notice tone="bad">{error}</Notice>
      </div>
    );
  if (!session) return <Reading />;
  return <Write s={session} id={key} />;
}

const Reading = () => (
  <div className="wrap flex items-center gap-2 text-ink-2" role="status">
    <Spinner />
    Reading the record…
  </div>
);

/** The buyer owes somebody else than the seller only while a financier holds the invoice. */
const canBeSent = (r: InvoiceRecord | null): r is InvoiceRecord & { owner: string } =>
  !!r?.owner && (r.status === Status.Pledged || r.status === Status.PartiallyPaid);

function Write({ s, id }: { s: Session; id: string }) {
  const [record, setRecord] = useState<InvoiceRecord | null>();
  const [taken, setTaken] = useState<TimelineEvent>();
  const task = useTask();
  const [names, setNames] = useState<Names>({});
  const [code, setCode] = useState<string>();
  const [site, setSite] = useState('');
  /** How the buyer pays. A holder who paid the seller by bank is paid that way too, unless they say otherwise. */
  const [bank, setBank] = useState<boolean>();
  const read = useCallback(async () => {
    const { result } = await s.registry.record({ key: fromHex(id) });
    const found = (result as unknown as InvoiceRecord | undefined) ?? null;
    setRecord(found);
    return found;
  }, [s, id]);
  const silent = useUntilAnswered(read);
  // Money may come in, or the invoice may change hands, while the page is open.
  useEffect(() => {
    const look = () => void read().catch(() => undefined);
    addEventListener('focus', look);
    return () => removeEventListener('focus', look);
  }, [read]);
  useEffect(() => {
    setSite(location.origin);
    qrPicture(`${location.origin}/buyer?key=${id}`).then(setCode, () => undefined);
  }, [id]);
  const owner = record?.owner;
  useEffect(() => {
    setTaken(undefined);
    if (!owner) return;
    let here = true;
    // The letter is complete without these two.
    get<{ record?: Row; events?: TimelineEvent[] }>(`/api/records/${id}`).then(
      ({ record: row, events }) => {
        // The index may not know the newest holder yet.
        if (!here || row?.owner !== owner) return;
        setTaken(events?.findLast((e) => e.type === 'pledged' || e.type === 'transferred'));
        setBank((chosen) => chosen ?? byBank(s.config, row));
      },
      () => undefined,
    );
    return () => {
      here = false;
    };
  }, [s, id, owner]);
  /** What goes on paper must be true now, not when the page was opened. */
  const printNow = async () => {
    // By then the letter shows what was just read.
    if (canBeSent(await read())) setTimeout(() => print(), 50);
  };

  if (record === undefined)
    return silent ? (
      <div className="wrap">
        <Notice>The network does not answer at the moment. This page keeps asking.</Notice>
      </div>
    ) : (
      <Reading />
    );
  if (!canBeSent(record)) {
    return (
      <div className="wrap">
        <Notice>
          {!record
            ? 'This invoice is not in the register.'
            : record.status === Status.Registered
              ? 'Nobody has financed this invoice, so the buyer still pays the seller.'
              : record.status === Status.Disputed
                ? 'The buyer disputes this invoice. Settle that first.'
                : 'This invoice is closed. There is nothing left to pay.'}{' '}
          <Link className="link" href={record ? `/explorer?key=${id}` : '/explorer'}>
            See the register
          </Link>
          .
        </Notice>
      </div>
    );
  }
  const symbol = record.token === s.config.tokens.EURC ? 'EURC' : 'USDC';
  const blank = (field: keyof Names, what: string): ReactNode =>
    names[field]?.trim() ? (
      <strong>{names[field]!.trim()}</strong>
    ) : (
      <span className="border-b border-ink/50 px-1 text-ink-2">{what}</span>
    );
  const number = NUMBERS[record.jurisdiction];
  const typed = names.id?.trim();
  const matches = !!typed && madeFrom(record.jurisdiction, typed) === id;
  const left = record.owed - record.paid;
  // Payments that came through the register, in the invoice's own currency.
  const rest = record.owed > 0n ? (record.face * left + record.owed - 1n) / record.owed : record.face;
  const link = (path: string) => (
    <a className="link mono text-[0.82rem] break-all" href={path}>
      {site}
      {path}
    </a>
  );

  return (
    <div className="wrap grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)] print:block">
      <form
        className="grid gap-4 print:hidden"
        onSubmit={(e) => {
          e.preventDefault();
          void task.run('print', printNow);
        }}
      >
        <h2 className="text-[1.7rem]!">Fill in the names</h2>
        <p className="text-ink-2">
          The register does not know them. What you type stays on this page: it is not sent or saved.
        </p>
        {FIELDS.map(([field, label]) => (
          <label key={field} className="field">
            <span>{label}</span>
            <input
              className="input"
              value={names[field] ?? ''}
              maxLength={90}
              autoComplete="off"
              onChange={(e) => setNames((n) => ({ ...n, [field]: e.target.value }))}
            />
          </label>
        ))}
        {number && (
          <label className="field">
            <span>{number}, from the invoice</span>
            <input
              className="input mono text-[0.85rem]!"
              value={names.id ?? ''}
              maxLength={90}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setNames((n) => ({ ...n, id: e.target.value }))}
            />
            {typed && (
              <small role="status" className={matches ? 'text-ok' : 'text-red'}>
                {matches
                  ? 'This is the number that the record was made from.'
                  : 'The record was not made from this number, so it stays out of the letter.'}
              </small>
            )}
          </label>
        )}
        <fieldset className="grid gap-1">
          <legend className="label">How should the buyer pay you?</legend>
          {(
            [
              [true, `By bank, in ${record.currency}`],
              [false, `Through the register, in test ${symbol}`],
            ] as const
          ).map(([value, label]) => (
            <label key={label} className="flex min-h-11 items-center gap-3">
              <input
                type="radio"
                name="way"
                className="size-5 accent-ink"
                checked={!!bank === value}
                onChange={() => setBank(value)}
              />
              {label}
            </label>
          ))}
        </fieldset>
        {bank && (
          <label className="field">
            <span>Your bank details, as the buyer needs them</span>
            <textarea
              className="input min-h-24"
              value={names.bank ?? ''}
              maxLength={300}
              autoComplete="off"
              onChange={(e) => setNames((n) => ({ ...n, bank: e.target.value }))}
            />
          </label>
        )}
        <button type="submit" className="btn w-fit" aria-busy={!!task.busy}>
          {task.busy ? 'Reading the record again…' : 'Print it or save it as a PDF'}
        </button>
        <TaskError task={task} />
        <p className="text-[0.95rem] text-ink-2">
          This is a draft, not legal advice. Whether such a letter binds the buyer differs from country to country, so
          ask a lawyer before you rely on it.
        </p>
      </form>

      <article className="sheet wrap-anywhere px-6 py-8 sm:px-10 print:border-0 print:p-0" aria-labelledby="notice">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h2 id="notice">Notice of assignment</h2>
          <Mock>TEST, no money is owed</Mock>
        </div>
        <dl className="mt-6 grid grid-cols-[4.5rem_1fr] gap-y-1.5">
          <dt className="text-ink-2">Date</dt>
          <dd>{day(Date.now() / 1000)}</dd>
          <dt className="text-ink-2">To</dt>
          <dd>{blank('buyer', 'the buyer')}</dd>
          <dt className="text-ink-2">From</dt>
          <dd>{blank('me', 'the holder of the invoice')}</dd>
          <dt className="text-ink-2">About</dt>
          <dd>
            Invoice {blank('number', 'number')} of {blank('date', 'date')} from {blank('seller', 'the seller')},{' '}
            <strong className="figure">{money(record.face, record.currency)}</strong>
            {record.due ? `, due ${day(record.due)}` : ''}
          </dd>
          {matches && (
            <>
              <dt className="text-ink-2">{number}</dt>
              <dd className="mono text-[0.82rem] break-all">{typed}</dd>
            </>
          )}
        </dl>
        <div className="mt-6 grid max-w-[62ch] gap-4">
          <p>
            {blank('seller', 'The seller')} has sold us this invoice. Please pay it{' '}
            {bank ? 'to our account below' : 'through the register below'}, and not to the seller.
          </p>
          <div className="flex flex-wrap items-start gap-6">
            {code && (
              <img
                src={code}
                alt={
                  bank
                    ? 'QR code that opens the record of this invoice'
                    : 'QR code that opens the page for paying this invoice'
                }
                width={132}
                height={132}
                className="border border-rule bg-white p-1.5"
              />
            )}
            <div className="min-w-0 flex-1 basis-64">
              <h3>How to pay</h3>
              {bank ? (
                <>
                  <p className="mt-1">
                    Please pay <strong className="figure">{money(rest, record.currency)}</strong> by bank to:
                  </p>
                  <p className="mt-1 whitespace-pre-line">{blank('bank', 'bank details of the holder')}</p>
                  <p className="mt-2">
                    The register does not see bank payments. Once yours has arrived, we close the invoice there. Scan
                    the code to see who holds it.
                  </p>
                </>
              ) : (
                <p className="mt-1">
                  Scan the code, or open {link(`/buyer?key=${id}`)}. Still to pay:{' '}
                  <strong className="figure">
                    {amount(left)} test {symbol}
                  </strong>
                  {record.currency !== 'USD' && (
                    <>
                      , which is {money(rest, record.currency)} at the{' '}
                      {record.currency === 'INR' ? 'MOCK rate' : 'rate'} of the day we bought it
                    </>
                  )}
                  . The contract sends your payment to whoever holds the invoice on that day.
                </p>
              )}
            </div>
          </div>
          <div>
            <h3>How to check this letter</h3>
            <p className="mt-1">
              You do not have to believe us. The public record at {link(`/explorer?key=${id}`)} names the account that
              holds this invoice{taken ? ` since ${day(Date.parse(taken.at) / 1000)}` : ''}:
            </p>
            <p className="mono mt-1 text-[0.82rem] break-all">{record.owner}</p>
            {taken && (
              <p className="mt-2">
                The transaction that put it there: <span className="mono text-[0.82rem] break-all">{taken.tx}</span>
              </p>
            )}
          </div>
          {bank && (
            <p>
              Bank details in a letter can be forged. Before you pay, call the seller on a number you already have, and
              ask whether this is right.
            </p>
          )}
          <p>
            If you did not buy this, have already paid it, or do not agree with the amount, tell us before you pay:{' '}
            {blank('reach', 'phone or email')}.
          </p>
        </div>
        <div className="mt-14 grid grid-cols-2 gap-8 text-[0.95rem]">
          <p className="border-t border-ink pt-2">Signed for {names.me?.trim() || 'the holder'}</p>
          <p className="border-t border-ink pt-2">Signed for {names.seller?.trim() || 'the seller'}</p>
        </div>
      </article>
    </div>
  );
}
