'use client';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Mock, Notice, Spinner } from '@/components/ui';
import { count, dayInIndia, money } from '@/lib/format';
import {
  type Answer,
  type Gap,
  type Register,
  type Row,
  type Tone,
  answer,
  check,
  codesIn,
  compare,
  pagesText,
  remembering,
  rowsOf,
  toCsv,
  unread,
} from '@/lib/pile';
import { testInvoice } from '@/lib/play';
import { toHex } from '@pledge/sdk';
import { signedIn } from '@/lib/qr';
import { type Session, ready, useSession } from '@/lib/session';

const TONES: Record<Tone, { name: string; line: string; look: string }> = {
  stop: { name: 'Stop', line: 'border-l-red', look: 'border-red/30 bg-red-wash text-red' },
  look: { name: 'Look again', line: 'border-l-ink-2', look: 'border-ink/40 bg-inset text-ink' },
  fine: { name: 'Fine', line: 'border-l-ok', look: 'border-ok/30 bg-ok-wash text-ok' },
};
/** Calls to the public server at one time. */
const AT_ONCE = 8;
const SHOWN = 100;

const registerOf = (s: Session): Register =>
  remembering({
    key: async (kid) => (await s.registry.gov_key({ kid })).result ?? undefined,
    record: async (key) => (await s.registry.record({ key })).result ?? undefined,
  });

export function Desk({ sample }: { sample: string }) {
  const { session, error } = useSession();
  const [rows, setRows] = useState<Row[]>([]);
  const [gaps, setGaps] = useState<Gap[]>([]);
  const [reading, setReading] = useState<{ done: number; of: number; page?: number; pages?: number }>();
  const [message, setMessage] = useState<string>();
  const [only, setOnly] = useState<Tone>();
  const [over, setOver] = useState(false);
  const [text, setText] = useState('');
  const [all, setAll] = useState(false);
  const [sampling, setSampling] = useState(false);
  const ids = useRef(0);
  // A pile that was cleared must not fill up again from work still under way.
  const turn = useRef(0);
  /** The files being read, as long as any are. More can be dropped meanwhile. */
  const stack = useRef<File[]>(undefined);
  const register = useMemo(() => session && registerOf(session), [session]);
  // Files can be dropped before the register is known. A ref, so that work already under way finds it too.
  const known = useRef(register);

  const others = useMemo(() => compare(rows), [rows]);
  const answers = rows.map((row) => ({ row, a: answer(row, others.get(row.id)) }));
  const waiting = answers.filter(({ a }) => !a).length;
  const number = (tone: Tone) => answers.filter(({ a }) => a?.tone === tone).length;
  const listed = only ? answers.filter(({ a }) => a?.tone === only) : answers;

  /** Checks rows a few at a time and shows each answer as it comes. */
  const ask = async (these: Row[]) => {
    const from = known.current;
    if (!from) return;
    const mine = turn.current;
    const queue = these.filter((r) => r.token);
    await Promise.all(
      Array.from({ length: AT_ONCE }, async () => {
        for (let row = queue.shift(); row && mine === turn.current; row = queue.shift()) {
          const done = await check(row, from);
          if (mine === turn.current) setRows((r) => r.map((x) => (x.id === done.id ? done : x)));
        }
      }),
    );
  };

  useEffect(() => {
    known.current = register;
    if (register) void ask(rows.filter((r) => !r.checked && !r.silent));
    // Once, for the rows that waited for the register.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [register]);

  const put = (fresh: Omit<Row, 'id'>[]) => {
    const added = fresh.map((r) => ({ ...r, id: ++ids.current }));
    setRows((r) => [...r, ...added]);
    return ask(added);
  };

  /** Only the ones the register did not answer about. */
  const again = () => {
    const these = rows.filter((r) => r.silent).map(({ id, source, token, sample }) => ({ id, source, token, sample }));
    setRows((r) => r.map((x) => these.find((t) => t.id === x.id) ?? x));
    void ask(these);
  };

  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    setMessage(undefined);
    if (stack.current) {
      const of = stack.current.push(...files);
      setReading((r) => r && { ...r, of });
      return;
    }
    const mine = turn.current;
    const pile = (stack.current = [...files]);
    const checks: Promise<void>[] = [];
    for (let i = 0; i < pile.length; i++) {
      const file = pile[i]!;
      setReading({ done: i, of: pile.length });
      const onPage = (page: number, pages: number) => {
        if (mine === turn.current) setReading({ done: i, of: pile.length, page, pages });
      };
      const { fresh, bare }: { fresh: Omit<Row, 'id'>[]; bare: number[] } = await codesIn(file, onPage).then(
        (found) => ({ fresh: rowsOf(file.name, found), bare: (found.codes.length && found.bare) || [] }),
        (e: unknown) => ({ fresh: [{ source: file.name, unread: unread(e) }], bare: [] }),
      );
      if (mine !== turn.current) return;
      if (bare.length) setGaps((g) => [...g, { source: file.name, pages: bare }]);
      checks.push(put(fresh));
    }
    stack.current = undefined;
    setReading(undefined);
    await Promise.all(checks);
  };

  const addText = () => {
    const codes = [...new Set(signedIn(text))];
    if (!codes.length)
      return setMessage('There is no signed QR text in this. Each one starts with eyJ and has two dots.');
    setMessage(undefined);
    setText('');
    void put(codes.map((token, i) => ({ source: codes.length > 1 ? `Pasted ${i + 1}` : 'Pasted', token })));
  };

  /** Seven invoices to try the page with: two made just now, the government's published one, and four that show a problem. */
  const addSample = async () => {
    const { free, taken } = ready(session).config.showcase!;
    const [h, p, s] = free.document.split('.') as [string, string, string];
    const raised = btoa(atob(p.replace(/-/g, '+').replace(/_/g, '/')).replace('897.62', '997.62'))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const mine = turn.current;
    setSampling(true);
    // Without the service, the other five still show what the page does.
    const fresh = await testInvoice(1250.5).catch(() => undefined);
    setSampling(false);
    if (mine !== turn.current) return;
    const pile = [
      ...[fresh?.document, fresh?.twin].flatMap((token, i) =>
        token ? [{ source: `monday-0${7 + i}.pdf`, token }] : [],
      ),
      { source: 'government-sample.pdf', token: sample },
      { source: 'monday-11.pdf', token: free.document },
      { source: 'monday-11-revised.pdf', token: [h, raised, s].join('.') },
      { source: 'tuesday-02.pdf', token: taken.document },
      { source: 'other-seller-19.pdf', token: free.document },
    ];
    await put(pile.map((r) => ({ ...r, sample: true })));
  };

  const clear = () => {
    turn.current++;
    stack.current = undefined;
    setRows([]);
    setGaps([]);
    setReading(undefined);
    setMessage(undefined);
    setOnly(undefined);
    setAll(false);
  };

  const download = () => {
    const link = Object.assign(document.createElement('a'), {
      href: URL.createObjectURL(new Blob([`\ufeff${toCsv(rows, gaps)}`], { type: 'text/csv' })),
      download: 'invoice-check.csv',
    });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  };

  return (
    <section className="wrap mt-6" aria-label="Your invoices">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void addFiles([...e.dataTransfer.files]);
        }}
        className={`border-2 border-dashed px-5 py-8 md:px-8 ${over ? 'border-ink bg-ok-wash' : 'border-ink/40 bg-sheet'}`}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <label
            className={`btn cursor-pointer focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-taken ${register ? '' : 'pointer-events-none opacity-50'}`}
          >
            Choose invoices
            <input
              type="file"
              multiple
              accept="application/pdf,image/*,.csv,.txt,.json"
              className="sr-only"
              disabled={!register}
              onChange={(e) => {
                void addFiles([...(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
          </label>
          <span className="text-ink-2">
            PDFs, photos, or a text file with the QR texts. You can also drop them here.
          </span>
        </div>
        <details className="mt-4">
          <summary className="link min-h-11 w-fit cursor-pointer content-center">Paste QR texts instead</summary>
          <label className="field mt-2">
            <span>One or more signed QR texts</span>
            <textarea
              className="input"
              rows={5}
              spellCheck={false}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn btn-line btn-small mt-3"
            disabled={!register || !text.trim()}
            onClick={addText}
          >
            Check these
          </button>
        </details>
        {session?.config.showcase && session.config.demo && rows.length === 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <button type="button" className="link min-h-11" disabled={sampling} onClick={() => void addSample()}>
              {sampling ? 'Making the sample pile…' : 'No invoices at hand? Try a sample pile of seven'}
            </button>
            <Mock />
          </div>
        )}
      </div>
      {error && (
        <div className="mt-5">
          <Notice tone="bad">{error}</Notice>
        </div>
      )}
      {message && (
        <div className="mt-5">
          <Notice tone="bad">{message}</Notice>
        </div>
      )}

      {(rows.length > 0 || reading) && (
        <div className="mt-10">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 aria-live="polite" className="flex items-center gap-3 text-[1.7rem]!">
              {reading ? (
                <>
                  <Spinner />
                  Reading file {reading.done + 1} of {reading.of}
                </>
              ) : waiting ? (
                <>
                  <Spinner />
                  Checking, {waiting} to go
                </>
              ) : (
                headline(rows)
              )}
            </h2>
            <div className="flex flex-wrap gap-3">
              {!waiting && rows.some((r) => r.silent) && (
                <button type="button" className="btn btn-small" onClick={again}>
                  Ask again
                </button>
              )}
              <button
                type="button"
                className="btn btn-line btn-small"
                onClick={download}
                disabled={!!reading || waiting > 0}
              >
                Download as a spreadsheet
              </button>
              <button type="button" className="btn btn-line btn-small" onClick={clear}>
                Clear
              </button>
            </div>
          </div>
          {/* Not in the heading, which is read out whenever it changes. */}
          {(reading?.pages ?? 0) > 1 && (
            <p className="mt-1 text-ink-2">
              Page {reading!.page} of {reading!.pages}
            </p>
          )}
          {rows.some((r) => r.sample) && (
            <p className="mt-3 max-w-[70ch] text-[0.95rem] text-ink-2">
              <Mock /> The sample files have made-up names. One is the government&rsquo;s published sample. The others
              carry a TEST key, and the register answers about them for real.
            </p>
          )}
          {gaps.length > 0 && !reading && (
            <div className="mt-5">
              <Notice>
                <strong>Pages without a signed code:</strong>{' '}
                {gaps
                  .slice(0, 20)
                  .map((g) => `${g.source}, ${pagesText(g.pages)}`)
                  .join('; ')}
                {gaps.length > 20 && `; and ${gaps.length - 20} more files, listed in the spreadsheet`}. They can be
                second pages. If one of them is an invoice, it was not checked: add a sharper picture of it.
              </Notice>
            </div>
          )}
          <div className="mt-5 flex flex-wrap gap-2" role="group" aria-label="Show only">
            {(['stop', 'look', 'fine'] as const).map((tone) => (
              <button
                key={tone}
                type="button"
                aria-pressed={only === tone}
                onClick={() => setOnly(only === tone ? undefined : tone)}
                className={`min-h-11 border px-4 ${TONES[tone].look} ${only === tone ? 'outline-3 outline-ink' : ''}`}
              >
                <strong className="figure">{number(tone)}</strong> {TONES[tone].name.toLowerCase()}
              </button>
            ))}
          </div>
          <ul className="sheet rows mt-5">
            {listed.slice(0, all ? undefined : SHOWN).map(({ row, a }) => (
              <Line key={row.id} row={row} a={a} />
            ))}
            {listed.length === 0 && <li className="px-5 py-6">None.</li>}
          </ul>
          {!all && listed.length > SHOWN && (
            <button type="button" className="btn btn-line mt-5" onClick={() => setAll(true)}>
              Show {count(listed.length - SHOWN)} more
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/** Files without an invoice are not counted as invoices. */
function headline(rows: Row[]): string {
  const read = rows.filter((r) => r.token).length;
  const not = rows.length - read;
  return `${count(read)} ${read === 1 ? 'invoice' : 'invoices'} checked${not ? `, ${count(not)} not read` : ''}`;
}

function Line({ row, a }: { row: Row; a: Answer | undefined }) {
  const invoice = row.checked?.ok ? row.checked.invoice : row.checked?.claims;
  return (
    <li
      className={`grid gap-x-6 gap-y-2 border-l-4 px-5 py-4 md:grid-cols-[1.1fr_0.8fr_1.6fr] ${a ? TONES[a.tone].line : 'border-l-rule'}`}
    >
      <div className="min-w-0">
        <p className="font-semibold break-words">{row.source}</p>
        {invoice && (
          <dl className="mono grid grid-cols-[4.2rem_1fr] text-[0.8rem] break-all text-ink-2">
            <dt>Number</dt>
            <dd>{invoice.documentNumber}</dd>
            <dt>Seller</dt>
            <dd>{invoice.sellerGstin}</dd>
            <dt>Buyer</dt>
            <dd>{invoice.buyerGstin}</dd>
          </dl>
        )}
      </div>
      <div>
        {invoice && (
          <>
            <p className="figure">{money(invoice.face, 'INR')}</p>
            <p className="text-[0.9rem] text-ink-2">{dayInIndia(invoice.issued)}</p>
          </>
        )}
      </div>
      <div>
        {a ? (
          <>
            <span className={`chip ${TONES[a.tone].look}`}>{a.title}</span>
            {row.checked?.ok && row.checked.test && (
              <span className="chip ml-2 border-dashed border-ink/50">TEST key</span>
            )}
            <p className="mt-1.5 text-[0.95rem]">
              {a.text}
              {row.record && row.checked?.ok && (
                <>
                  {' '}
                  <Link className="link" href={`/explorer?key=${toHex(row.checked.invoice.key)}`}>
                    See its record
                  </Link>
                </>
              )}
            </p>
          </>
        ) : (
          <p className="flex items-center gap-2 text-ink-2">
            <Spinner />
            Asking the register
          </p>
        )}
      </div>
    </li>
  );
}
