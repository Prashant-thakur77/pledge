'use client';
// A notice of assignment to print. The facts come from the contract, the names
// from the person who writes it, and those never leave the page.
import { Status, fromHex } from '@pledge/sdk';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { Mock, Notice, Spinner } from '@/components/ui';
import type { InvoiceRecord } from '@/lib/contract';
import { amount, day, money } from '@/lib/format';
import { qrPicture } from '@/lib/qr-write';
import { type TimelineEvent, get } from '@/lib/records';
import { type Session, explain, useSession } from '@/lib/session';

const FIELDS = [
  ['buyer', 'The buyer’s name'], ['seller', 'The seller’s name'], ['number', 'Invoice number'], ['me', 'Your name or company'], ['reach', 'Your phone or email'],
] as const;
type Names = Partial<Record<(typeof FIELDS)[number][0], string>>;

export function Letter() {
  const { session, error } = useSession();
  const key = (useSearchParams().get('key') ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(key)) {
    return <div className="wrap"><Notice>Open this page from an invoice you hold, on the <Link className="link" href="/factor">financier desk</Link>.</Notice></div>;
  }
  if (error) return <div className="wrap"><Notice tone="bad">{error}</Notice></div>;
  if (!session) return <Reading />;
  return <Write s={session} id={key} />;
}

const Reading = () => <div className="wrap flex items-center gap-2 text-ink-2" role="status"><Spinner />Reading the record…</div>;

function Write({ s, id }: { s: Session; id: string }) {
  const [record, setRecord] = useState<InvoiceRecord | null>();
  const [taken, setTaken] = useState<TimelineEvent>();
  const [error, setError] = useState<string>();
  const [names, setNames] = useState<Names>({});
  const [code, setCode] = useState<string>();
  const [site, setSite] = useState('');
  useEffect(() => {
    setSite(location.origin);
    s.registry.record({ key: fromHex(id) }).then(({ result }) => {
      const found = result as unknown as InvoiceRecord | undefined;
      setRecord(found ?? null);
      if (!found?.owner) return;
      // The letter is complete without these two.
      get<{ events?: TimelineEvent[] }>(`/api/records/${id}`).then(({ events }) => setTaken(events?.findLast((e) => e.type === 'pledged' || e.type === 'transferred')), () => undefined);
      qrPicture(`${location.origin}/buyer?key=${id}`).then(setCode, () => undefined);
    }).catch((e: unknown) => setError(explain(e)));
  }, [s, id]);

  if (error) return <div className="wrap"><Notice tone="bad">{error}</Notice></div>;
  if (record === undefined) return <Reading />;
  if (!record?.owner || (record.status !== Status.Pledged && record.status !== Status.PartiallyPaid)) {
    return (
      <div className="wrap"><Notice>
        {!record ? 'This invoice is not in the register.' : record.status === Status.Registered ? 'Nobody has financed this invoice, so the buyer still pays the seller.'
          : record.status === Status.Disputed ? 'The buyer disputes this invoice. Settle that first.' : 'This invoice is closed. There is nothing left to pay.'} <Link className="link" href={record ? `/explorer?key=${id}` : '/explorer'}>See the register</Link>.
      </Notice></div>
    );
  }
  const symbol = record.token === s.config.tokens.EURC ? 'EURC' : 'USDC';
  const blank = (field: keyof Names, what: string): ReactNode => names[field]?.trim()
    ? <strong>{names[field]!.trim()}</strong>
    : <span className="border-b border-ink/50 px-1 text-ink-2">{what}</span>;
  const link = (path: string) => <a className="link mono text-[0.82rem] break-all" href={path}>{site}{path}</a>;

  return (
    <div className="wrap grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)] print:block">
      <form className="grid gap-4 print:hidden" onSubmit={(e) => { e.preventDefault(); print(); }}>
        <h2 className="text-[1.7rem]!">Fill in the names</h2>
        <p className="text-ink-2">The register does not know them. What you type stays on this page: it is not sent or saved.</p>
        {FIELDS.map(([field, label]) => (
          <label key={field} className="field"><span>{label}</span>
            <input className="input" value={names[field] ?? ''} maxLength={90} autoComplete="off" onChange={(e) => setNames((n) => ({ ...n, [field]: e.target.value }))} /></label>
        ))}
        <button type="submit" className="btn w-fit">Print it or save it as a PDF</button>
        <p className="text-[0.95rem] text-ink-2">This is a draft, not legal advice. Whether such a letter binds the buyer differs from country to country, so ask a lawyer before you rely on it.</p>
      </form>

      <article className="sheet px-6 py-8 sm:px-10 print:border-0 print:p-0" aria-labelledby="notice">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h2 id="notice">Notice of assignment</h2>
          <Mock>TEST, no money is owed</Mock>
        </div>
        <dl className="mt-6 grid grid-cols-[4.5rem_1fr] gap-y-1.5">
          <dt className="text-ink-2">Date</dt><dd>{day(Date.now() / 1000)}</dd>
          <dt className="text-ink-2">To</dt><dd>{blank('buyer', 'the buyer')}</dd>
          <dt className="text-ink-2">From</dt><dd>{blank('me', 'the holder of the invoice')}</dd>
          <dt className="text-ink-2">About</dt>
          <dd>Invoice {blank('number', 'number')} from {blank('seller', 'the seller')}, <strong className="figure">{money(record.face, record.currency)}</strong>{record.due ? `, due ${day(record.due)}` : ''}</dd>
        </dl>
        <div className="mt-6 grid max-w-[62ch] gap-4">
          <p>{blank('seller', 'The seller')} has sold us this invoice. Please pay it through the register below, and not to the seller.</p>
          <div className="flex flex-wrap items-start gap-6">
            {code && <img src={code} alt="QR code that opens the page for paying this invoice" width={132} height={132} className="border border-rule bg-white p-1.5" />}
            <div className="min-w-0 flex-1 basis-64">
              <h3>How to pay</h3>
              <p className="mt-1">Scan the code, or open {link(`/buyer?key=${id}`)}. Still to pay: <strong className="figure">{amount(record.owed - record.paid)} test {symbol}</strong>. The contract sends your payment to whoever holds the invoice on that day.</p>
            </div>
          </div>
          <div>
            <h3>How to check this letter</h3>
            <p className="mt-1">You do not have to believe us. The public record at {link(`/explorer?key=${id}`)} names the account that holds this invoice{taken ? ` since ${day(Date.parse(taken.at) / 1000)}` : ''}:</p>
            <p className="mono mt-1 text-[0.82rem] break-all">{record.owner}</p>
            {taken && <p className="mt-2">The transaction that put it there: <span className="mono text-[0.82rem] break-all">{taken.tx}</span></p>}
          </div>
          <p>If you did not buy this, have already paid it, or do not agree with the amount, tell us before you pay: {blank('reach', 'phone or email')}.</p>
        </div>
        <div className="mt-14 grid grid-cols-2 gap-8 text-[0.95rem]">
          <p className="border-t border-ink pt-2">Signed for {names.me?.trim() || 'the holder'}</p>
          <p className="border-t border-ink pt-2">Signed for {names.seller?.trim() || 'the seller'}</p>
        </div>
      </article>
    </div>
  );
}
