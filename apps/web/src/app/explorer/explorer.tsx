'use client';
import { Seal } from '@/components/seal';
import { Level, Status, indiaKey, parseChave, parseIndiaQr, toHex } from '@pledge/sdk';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { HiddenBuyer } from '@/components/hidden-buyer';
import { InvoiceLine } from '@/components/invoice-line';
import { SimilarInvoices } from '@/components/similar';
import { PartyLookup, PaymentRecord } from '@/components/standing';
import { FieldRow, Id, Notice, OLD, Spinner, TaskButton, Verdict, useTask } from '@/components/ui';
import { amount, atMost, count, moment, short } from '@/lib/format';
import {
  type Blocked,
  type Row,
  type Similar,
  type TimelineEvent,
  inOrder,
  isOld,
  isRegistered,
  useApi,
} from '@/lib/records';
import { isHidden } from '@/lib/private';
import { byBank, useSession } from '@/lib/session';

interface Stats {
  invoices: number;
  sellers: number;
  financed: number;
  by_level: Record<string, number>;
  by_status: Record<string, number>;
  signed_by_test_key: number;
  from_load_tests: number;
  signed_by_a_government: string[];
  advanced: Record<string, string>;
  repaid: Record<string, string>;
  blocked: { code: number; name: string; message: string; n: number }[];
}

/** An IRN and a register key look the same. */
const eitherOne = (text: string) => /^[0-9a-f]{64}$/i.test(text.trim());

/** The key of the invoice that the text names. 64 characters are read as an IRN, because an IRN must not be sent as it is. */
function keyFor(input: string): string {
  const text = input.trim();
  if (eitherOne(text)) return toHex(indiaKey(text.toLowerCase()));
  if (text.split('.').length === 3) return toHex(parseIndiaQr(text).key);
  if (/^[\dA-Z\s]{44,60}$/.test(text)) return toHex(parseChave(text).key);
  throw new Error('Enter a 64-character key or IRN, a signed QR text, or a 44-character access key.');
}

export function Explorer() {
  const router = useRouter();
  const key = (useSearchParams().get('key') ?? '').trim().toLowerCase();
  const [text, setText] = useState('');
  const task = useTask();
  const { error, clear } = task;
  const [missing, setMissing] = useState(false);
  /** The text was looked up as an IRN, and may be a key. */
  const [maybeKey, setMaybeKey] = useState<string>();
  const forget = useCallback(() => {
    clear();
    setMissing(false);
    setMaybeKey(undefined);
  }, [clear]);
  // A link on this page, or the browser's Back button, opens another record. The last search says nothing about that one.
  useEffect(() => {
    if (key) forget();
  }, [key, forget]);
  const search = (known?: string) => async () => {
    forget();
    // The record that was open before is no answer to a new search, and its link should open it again.
    if (key) router.push('/explorer');
    const k = known ?? keyFor(text);
    if (await isRegistered(k)) {
      router[key ? 'replace' : 'push'](`/explorer?key=${k}`);
      return;
    }
    setMissing(true);
    if (!known && eitherOne(text)) setMaybeKey(text.trim().toLowerCase());
  };
  return (
    <div className="wrap">
      <FieldRow>
        <label className="field grow">
          <span>Invoice</span>
          <input
            className="input mono text-[0.85rem]!"
            value={text}
            onChange={(e) => setText(e.target.value)}
            spellCheck={false}
          />
        </label>
        <TaskButton task={task} name="look" busyText="Looking it up…" disabled={!text.trim()} onRun={search()}>
          Look it up
        </TaskButton>
      </FieldRow>
      {error && (
        <div className="mt-4">
          <Notice tone="bad">{error}</Notice>
        </div>
      )}
      {missing && (
        <div className="mt-4">
          <Notice>
            Nobody has registered this invoice here, so the register cannot say whether it was sold. Before you pay, ask
            the seller to register it and offer it to you. You can check its signature{' '}
            <Link className="link" href="/check">
              in your browser
            </Link>
            .
            {maybeKey && (
              <>
                {' '}
                We read this as an IRN and sent only its hash. If it is a register key,{' '}
                <button type="button" className="link" onClick={() => void task.run('look', search(maybeKey))}>
                  look it up as a key
                </button>
                .
              </>
            )}
          </Notice>
        </div>
      )}
      {missing || error ? null : /^[0-9a-f]{64}$/.test(key) ? (
        <Detail key={key} id={key} />
      ) : (
        key && (
          <div className="mt-8">
            <Notice tone="bad">
              The key in this link is not an invoice key. A key has 64 characters: digits and the letters a to f.
            </Notice>
          </div>
        )
      )}
      <Overview />
    </div>
  );
}

const usd = (s: Record<string, string>, token: string | undefined) => amount(s[token ?? ''] ?? 0n);

function describe(e: TimelineEvent): string {
  const d = e.data;
  switch (e.type) {
    case 'registered':
      return `Registered at level ${d.level}`;
    case 'asked':
      return d.open ? 'Offered to financiers' : 'Offer withdrawn';
    case 'pledged':
      return `${d.external ? 'Taken by a financier that pays the seller itself' : 'Financed'}, for ${atMost(String(d.advance))}. The buyer owes ${amount(String(d.owed))}`;
    case 'paid':
      return `Buyer paid ${amount(String(d.amount))}, ${amount(String(d.total_paid))} in total`;
    case 'transferred':
      return 'Handed over to a new owner';
    case 'contested':
      return `Disputed by the buyer: ${d.reason}`;
    case 'resolved':
      return d.status === Status.Cancelled
        ? 'The arbiter upheld the dispute'
        : 'The dispute ended without being upheld';
    case 'closed':
      return (
        {
          [Status.Paid]: 'Paid in full',
          [Status.Released]: 'Closed by the financier',
          [Status.Cancelled]: 'Cancelled',
        }[Number(d.status)] ?? 'Closed'
      );
    default:
      return e.type;
  }
}

function Detail({ id }: { id: string }) {
  const { session } = useSession();
  const { data, error } = useApi<
    { record: Row; events: TimelineEvent[]; refused: number; similar: Similar[] } | { pending: true }
  >(`/api/records/${id}`, 8);
  if (error && !data)
    return (
      <div className="mt-8">
        <Notice tone="bad">{error}</Notice>
      </div>
    );
  if (!data) return null;
  if ('pending' in data)
    return (
      <div className="mt-8 flex items-center gap-2 text-ink-2" role="status">
        <Spinner />
        The ledger has this invoice. The explorer is adding it, and this page will show it in a few seconds.
      </div>
    );
  const { record: r, events, refused, similar = [] } = data;
  return (
    <section className="mt-12" aria-labelledby="record">
      <div className="flex items-center gap-5">
        <Seal
          id={id}
          size={72}
          engrave
          className={
            r.status === Status.Registered
              ? 'text-rose-ink'
              : r.owner && r.status < Status.Paid
                ? 'text-taken'
                : 'text-ink-2'
          }
          label="The seal drawn from this invoice's key"
        />
        <h2 id="record">
          {r.status === Status.Registered
            ? 'This invoice is free'
            : r.status === Status.Disputed
              ? 'This invoice is disputed'
              : r.owner && r.status < Status.Paid
                ? 'This invoice is taken'
                : 'This invoice is closed'}
        </h2>
      </div>
      {similar.length > 0 && (
        <div className="mt-6">
          <SimilarInvoices list={similar} />
        </div>
      )}
      <div className="sheet mt-6">
        <InvoiceLine row={r} />
        <dl className="grid gap-x-8 gap-y-3 border-t border-rule px-5 py-4 sm:grid-cols-3">
          <div>
            <dt className="head">Seller</dt>
            <dd>
              <Id value={r.seller} kind="address" />
            </dd>
          </div>
          <div>
            <dt className="head">Owner</dt>
            <dd>{r.owner ? <Id value={r.owner} kind="address" /> : 'Nobody'}</dd>
          </div>
          <div>
            <dt className="head">Advance paid by</dt>
            <dd>
              {!r.owner
                ? 'Nobody'
                : r.external
                  ? 'The financier, not through this register'
                  : 'This register, in one transaction'}
            </dd>
          </div>
        </dl>
        <ol className="rows border-t border-rule">
          {inOrder(events).map((e) => (
            <li key={e.id} className="grid gap-x-6 px-5 py-3 sm:grid-cols-[10rem_1fr_auto]">
              <time dateTime={e.at} className="text-ink-2">
                {moment(e.at)}
              </time>
              <span>{describe(e)}</span>
              <Id value={e.tx} kind="tx" />
            </li>
          ))}
        </ol>
      </div>
      {refused > 0 && (
        <p className="mt-4">
          The contract refused {count(refused)} attempt{refused > 1 ? 's' : ''} on this invoice.
        </p>
      )}
      {isHidden(r.buyer_ref) && <HiddenBuyer buyerRef={r.buyer_ref} />}
      {(r.owner || r.status === Status.Registered) && (
        <PaymentRecord
          id={id}
          token={r.token}
          level={r.level}
          financed={!!r.owner}
          owner={r.owner}
          unseen={!!session && byBank(session.config, r)}
        />
      )}
    </section>
  );
}

function Overview() {
  const { session } = useSession();
  const { data: stats, error: statsError } = useApi<Stats>('/api/stats', 15);
  const recent = useApi<{ records: Row[] }>('/api/records?visitors=1&limit=12', 12);
  const refusals = useApi<{ blocked: Blocked[] }>('/api/blocked', 12);
  const blocked = refusals.data?.blocked;
  const usdc = session?.config.tokens.USDC;
  // Shown together, so that nothing on the page moves while it loads.
  const error = (!stats && statsError) || (!recent.data && recent.error);
  if (error)
    return (
      <div className="mt-16">
        <Notice tone="bad">{error}</Notice>
      </div>
    );
  if (!stats || !recent.data || (!blocked && !refusals.error))
    return (
      <p className="mt-16 text-ink-2" role="status">
        Reading the register…
      </p>
    );
  return (
    <>
      {(isOld(stats) || isOld(recent.data)) && (
        <div className="mt-12">
          <Notice>{OLD}</Notice>
        </div>
      )}
      <section className="mt-16" aria-labelledby="totals">
        <h2 id="totals">The register now</h2>
        <dl className="mt-6 grid grid-cols-2 gap-x-8 gap-y-6 lg:grid-cols-4">
          {[
            ['Invoices', count(stats.invoices)],
            ['Financed', count(stats.financed)],
            ['USDC advanced through it', usd(stats.advanced, usdc)],
            ['USDC repaid through it', usd(stats.repaid, usdc)],
          ].map(([k, v]) => (
            <div key={k} className="border-t-[3px] border-ink pt-3">
              <dt className="text-ink-2">{k}</dt>
              <dd className="figure text-3xl font-bold [font-stretch:110%]">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-5 max-w-[72ch] text-lg">
          Our own load tests made {count(stats.from_load_tests)} of these invoices. The other{' '}
          {count(stats.invoices - stats.from_load_tests)} come from visitors, demonstrations and checks.
          {stats.signed_by_a_government[0] && (
            <>
              {' '}
              One invoice carries a genuine government signature:{' '}
              <a className="link" href={`/explorer?key=${stats.signed_by_a_government[0]}`}>
                the sample that India&rsquo;s invoice portal publishes
              </a>
              .
            </>
          )}
        </p>
        <p className="mt-3 max-w-[72ch] text-ink-2">
          {count(stats.signed_by_test_key)} carry a TEST signature. By level:{' '}
          {Object.entries(stats.by_level)
            .reverse()
            .map(([name, n]) => `${count(n)} at L${Level[name as keyof typeof Level]}`)
            .join(', ')}
          .
        </p>
      </section>

      <PartyLookup />

      <section className="mt-16" aria-labelledby="recent">
        <h2 id="recent">Latest invoices</h2>
        <p className="mt-3 text-ink-2">Without the load tests.</p>
        <div className="sheet rows mt-6">
          {recent.data.records.map((r) => (
            <InvoiceLine key={r.key} row={r} />
          ))}
        </div>
      </section>

      <section className="mt-16" aria-labelledby="blocked">
        <h2 id="blocked">Refused attempts</h2>
        <p className="mt-3 max-w-[64ch] text-ink-2">
          A wallet asks the contract before it sends anything, so a refused call costs nothing and leaves no
          transaction. Visitors&rsquo; browsers report these, and the service asks the contract again before listing
          one. The refusals on the{' '}
          <Link className="link" href="/evidence#replay">
            evidence page
          </Link>{' '}
          were sent anyway, to put them on the ledger.
        </p>
        <div className="sheet rows mt-6">
          {!blocked && <p className="px-5 py-6">{refusals.error}</p>}
          {blocked?.length === 0 && (
            <p className="px-5 py-6">None yet. Try to finance an invoice that someone else holds.</p>
          )}
          {blocked?.map((b) => (
            <p key={`${b.at}${b.fn}`} className="flex flex-wrap items-center gap-x-5 gap-y-1 px-5 py-3">
              <time dateTime={b.at} className="min-w-32 text-ink-2">
                {moment(b.at)}
              </time>
              <Verdict ok={false}>{b.name}</Verdict>
              <span>{b.message}</span>
              {b.key && (
                <a className="link ml-auto" href={`/explorer?key=${b.key}`}>
                  <span className="mono">{short(b.key, 8)}</span>
                </a>
              )}
            </p>
          ))}
        </div>
      </section>
    </>
  );
}
