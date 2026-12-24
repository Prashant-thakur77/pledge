'use client';
// The whole life of one invoice on one page. The visitor plays every part with
// throwaway keys, so there are no accounts to open or switch between.
import { type ErrorCode, type IndiaInvoice, Jurisdiction, Level, Status, fromHex, identifierHash, parseIndiaQr, toHex, utf8 } from '@pledge/sdk';
import { CallError, type Sent, type Submit, type Wallet, postTo, send } from '@pledge/wallet';
import { Keypair } from '@stellar/stellar-sdk';
import Link from 'next/link';
import { type ReactNode, useCallback, useRef, useState } from 'react';
import { Seal } from '@/components/seal';
import { Failed, Id, LevelChip, Mock, Notice, Spinner, StatusChip, TaskButton, Verdict, useTask } from '@/components/ui';
import type { InvoiceRecord, Receipt } from '@/lib/contract';
import { amount, money } from '@/lib/format';
import { patiently, pause, player } from '@/lib/play';
import { type Session, act, balanceOf, registryCall, relay, useSession } from '@/lib/session';

type Part = 'register' | 'finance' | 'again' | 'pay';
interface Line { text: string; hash?: string; over?: true }
interface Money { seller?: bigint; factor?: bigint; buyer?: bigint }

/** Sends a call on the register. */
const call = <T,>(s: Session, wallet: Wallet, fn: string, args: object, late: ErrorCode[] = [], submit: Submit = relay): Promise<Sent<T>> =>
  patiently(late, () => send<T>(s.net, wallet, registryCall(s, fn, args), submit));

export function Walk({ recordedRefusal }: { recordedRefusal?: string }) {
  const { session, error } = useSession();
  if (error) return <div className="wrap"><Notice tone="bad">{error}</Notice></div>;
  return <Steps session={session} recordedRefusal={recordedRefusal} />;
}

/** The page shows its steps before the network answers. Only the first button waits for the session. */
function Steps({ session, recordedRefusal }: { session?: Session; recordedRefusal?: string }) {
  const s = session!;
  const task = useTask();
  const [done, setDone] = useState<Part[]>([]);
  const [lines, setLines] = useState<Partial<Record<Part, Line[]>>>({});
  const [paper, setPaper] = useState<IndiaInvoice>();
  const [record, setRecord] = useState<InvoiceRecord>();
  const [money$, setMoney] = useState<Money>({});
  const [refusal, setRefusal] = useState<string>();
  const [seconds, setSeconds] = useState(0);
  const cast = useRef<{ seller?: Wallet; factor?: Promise<Wallet>; buyer?: Promise<Wallet> }>({});
  const receipt = useRef<Receipt>(undefined);
  const key = record && toHex(new Uint8Array(record.key));

  const say = (part: Part, text: string) => setLines((all) => ({ ...all, [part]: [...(all[part] ?? []), { text }] }));
  const sent = (part: Part, text: string, hash: string) =>
    setLines((all) => ({ ...all, [part]: [...(all[part] ?? []).slice(0, -1), { text, hash }] }));

  /** The same for a step that sends nothing to the network: it stays only while the visitor waits. */
  const did = (part: Part, text: string) =>
    setLines((all) => ({ ...all, [part]: [...(all[part] ?? []).slice(0, -1), { text, over: true }] }));

  const balances = useCallback(async () => {
    const { seller, factor, buyer } = cast.current;
    const read = async (w?: Wallet | Promise<Wallet>) => (w ? balanceOf(s, s.config.tokens.USDC, (await w).address) : undefined);
    const [a, b, c] = await Promise.all([read(seller), read(factor), read(buyer)].map((p) => p.catch(() => undefined)));
    setMoney({ seller: a, factor: b, buyer: c });
  }, [s]);

  /** The record as the contract has it, once it shows `status`. */
  const reread = async (id: Uint8Array, status: number) => {
    for (let i = 0; i < 8; i++) {
      const { result } = await s.registry.record({ key: id });
      if (result && (result.status === status || i === 7)) { setRecord(result as unknown as InvoiceRecord); break; }
      await pause(1000);
    }
    await balances();
  };

  const step = (part: Part, work: () => Promise<void>) => async () => {
    const start = performance.now();
    setLines((all) => ({ ...all, [part]: [] }));
    await work();
    // What was only a wait is not worth reading afterwards.
    setLines((all) => ({ ...all, [part]: all[part]?.filter((l) => l.hash) }));
    setSeconds((n) => n + (performance.now() - start) / 1000);
    setDone((d) => [...d, part]);
  };

  // The other two accounts are opened while the seller registers, so that nobody waits for them later.
  const openOthers = () => {
    for (const desk of ['factor', 'buyer'] as const) {
      const opening = player(s, desk, true);
      opening.then(() => void balances(), () => { if (cast.current[desk] === opening) cast.current[desk] = undefined; });
      cast.current[desk] = opening;
    }
  };

  const register = step('register', async () => {
    openOthers();
    say('register', 'Making an invoice and signing it with the TEST key');
    const r = await fetch('/api/demo/invoice', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ country: 'IN', total: 500 + Math.round(Math.random() * 40_000) / 100 }),
    });
    const made = (await r.json()) as { document: string; identifier: string; error?: string };
    if (!r.ok) throw new Error(made.error ?? 'The service did not make an invoice.');
    const invoice = parseIndiaQr(made.document);
    setPaper(invoice);
    did('register', `The invoice is signed: number ${invoice.documentNumber}, ${money(invoice.face, 'INR')}`);

    say('register', 'Opening a throwaway account for the seller');
    const seller = cast.current.seller ??= await player(s, 'seller', false);
    did('register', 'A throwaway account is open for the seller');
    void balances();

    say('register', 'Linking the seller’s made-up tax number to the account');
    const id = identifierHash(fromHex(s.config.id_salt), made.identifier);
    const link = await call(s, seller, 'bind', { account: seller.address, jurisdiction: Jurisdiction.India, id }, [], postTo('/api/demo/bind', { identifier: made.identifier }));
    sent('register', 'Linked the seller’s made-up tax number to the account', link.hash);

    say('register', 'The contract is checking the signature');
    const added = await call(s, seller, 'register', {
      seller: seller.address, evidence: { tag: 'IndiaQr', values: [utf8(made.document)] }, due: BigInt(Math.floor(Date.now() / 1000) + 60 * 86_400),
    }, [18]);
    sent('register', `Signature checked. ${money(invoice.face, 'INR')} registered, read from the signed document`, added.hash);
    await reread(invoice.key, Status.Registered);

    say('register', 'Offering it to every financier');
    const token = s.config.tokens.USDC;
    const quote = (await s.registry.quote_max_advance({ key: invoice.key, token })).result.unwrap();
    const offered = await call(s, seller, 'ask', {
      seller: seller.address, key: invoice.key,
      // Half a percent of room, because the exchange rate moves between now and the sale.
      ask: { token, min_advance: (quote * 995n) / 1000n, expires: BigInt(Math.floor(Date.now() / 1000) + 30 * 86_400), financier: undefined },
    }, [20]);
    sent('register', 'Offered to every financier', offered.hash);
  });

  const finance = step('finance', async () => {
    say('finance', 'Waiting for Financier A’s test money');
    if (!cast.current.factor) openOthers();
    const a = await cast.current.factor!;
    const token = s.config.tokens.USDC;
    const id = new Uint8Array(record!.key);
    say('finance', 'Locking the invoice and paying the seller');
    const advance = (await s.registry.quote_max_advance({ key: id, token })).result.unwrap();
    const { value, hash } = await call<Receipt>(s, a, 'pledge', { factor: a.address, key: id, advance, token, min_level: Level.GovSigned }, [20, 21]);
    receipt.current = value;
    sent('finance', `${amount(value.advance)} USDC went to the seller, and the record now names Financier A`, hash);
    await reread(id, Status.Pledged);
  });

  const again = step('again', async () => {
    say('again', 'Asking the contract to sell it once more');
    // The contract looks at the record before it looks at anyone's money, so this account needs none.
    const b = Keypair.random().publicKey();
    const args = { factor: b, key: new Uint8Array(record!.key), advance: receipt.current!.advance, token: s.config.tokens.USDC, min_level: Level.GovSigned };
    try {
      await act(s, { ...cast.current.seller!, address: b }, 'pledge', args);
    } catch (e) {
      if (!(e instanceof CallError) || e.code !== 2) throw e;
      setRefusal(e.message);
      return;
    }
    throw new Error('The contract accepted a second sale. That must never happen.');
  });

  const pay = step('pay', async () => {
    say('pay', 'Waiting for the buyer’s test money');
    if (!cast.current.buyer) openOthers();
    const buyer = await cast.current.buyer!;
    say('pay', 'Paying the invoice');
    const id = new Uint8Array(record!.key);
    const { value, hash } = await call<bigint>(s, buyer, 'pay', { payer: buyer.address, key: id, amount: receipt.current!.owed, token: s.config.tokens.USDC }, [17]);
    sent('pay', `${amount(value)} USDC went straight to Financier A, who holds the invoice`, hash);
    await reread(id, Status.Paid);
  });

  const restart = () => {
    setDone([]); setLines({}); setPaper(undefined); setRecord(undefined); setRefusal(undefined); setSeconds(0);
    receipt.current = undefined;
  };

  const PARTS: { part: Part; who: string; title: string; about: ReactNode; button: string; busy: string; run: () => Promise<void> }[] = [
    { part: 'register', who: 'Seller', title: 'Register an invoice', about: <>You get a made-up invoice signed with a <Mock>TEST key</Mock>. The contract checks the signature and reads the amount itself. This takes about half a minute; each later step takes some seconds.</>, button: 'Make and register an invoice', busy: 'Registering…', run: register },
    { part: 'finance', who: 'Financier A', title: 'Pay the seller early', about: 'Locking the invoice and paying the advance are one transaction. Either both happen or neither does.', button: 'Finance it as Financier A', busy: 'Financing…', run: finance },
    { part: 'again', who: 'Financier B', title: 'Buy the same invoice', about: 'The seller shows the same document to someone else. Without a shared register, this is where the money is lost.', button: 'Finance it again as Financier B', busy: 'Asking the contract…', run: again },
    { part: 'pay', who: 'Buyer', title: 'Pay the invoice', about: 'The buyer does not need to know who bought it. The contract sends the payment to the owner on record.', button: 'Pay it as the buyer', busy: 'Paying…', run: pay },
  ];
  const now = PARTS.find((p) => !done.includes(p.part))?.part;
  const hashes = Object.values(lines).flat().filter((l) => l.hash).length;

  return (
    <div className="wrap grid items-start gap-10 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <div>
        <ol className="sheet rows">
          {PARTS.map(({ part, who, title, about, button, busy, run }, i) => {
            const open = part === now;
            const over = done.includes(part);
            return (
              <li key={part} aria-current={open ? 'step' : undefined} className="grid gap-x-6 gap-y-2 px-5 py-6 sm:grid-cols-[7rem_1fr]">
                <p className={`pt-0.5 ${open || over ? 'font-semibold' : 'text-ink-2'}`}>{i + 1}. {who}</p>
                <div>
                  <h2 className={`font-sans! text-[1.25rem]! leading-snug! ${open || over ? 'font-semibold!' : 'font-normal! text-ink-2'}`}>{title}</h2>
                  <p className="mt-1 max-w-[56ch] text-ink-2">{about}</p>
                  {lines[part] && lines[part].length > 0 && (
                    <ul className="mt-4 grid gap-1.5 text-[0.95rem]" aria-live="polite">
                      {lines[part].map((l, n) => (
                        <li key={l.text} className="flex flex-wrap items-baseline gap-x-3">
                          <span>{!l.hash && open && task.busy && n === lines[part]!.length - 1 && <span className="mr-2 inline-block align-[-2px]"><Spinner /></span>}{l.text}{l.hash || l.over ? '.' : ''}</span>
                          {l.hash && <Id value={l.hash} kind="tx" />}
                        </li>
                      ))}
                    </ul>
                  )}
                  {part === 'again' && refusal && (
                    <div className="stamp mt-4" role="status">
                      <Verdict ok={false}>Refused</Verdict>
                      <p className="mt-2 max-w-[56ch] text-lg font-medium text-red">{refusal}</p>
                      <p className="mt-1 max-w-[56ch] text-[0.95rem] text-ink-2">
                        The call was stopped before it was sent, so there is no transaction and no fee.
                        {recordedRefusal && <> A refusal that was forced onto the ledger is <a className="link" href={recordedRefusal} target="_blank" rel="noreferrer">recorded here</a>.</>}
                      </p>
                    </div>
                  )}
                  {open && <div className="mt-5"><TaskButton task={task} name={part} busyText={busy} disabled={!session} onRun={run}>{session ? button : <><Spinner />Connecting…</>}</TaskButton></div>}
                  {open && task.error && <div className="mt-4"><Failed task={task} /></div>}
                </div>
              </li>
            );
          })}
        </ol>
        {/* On a phone the record is far below the buttons, so what changed is kept in sight. */}
        {record && now && (
          <div className="sticky bottom-0 z-20 -mx-5 grid grid-cols-3 gap-x-3 border-t border-ink bg-sheet px-5 py-3 text-[0.85rem] lg:hidden" aria-hidden="true">
            {([['Seller', money$.seller], ['Financier A', money$.factor], ['Buyer', money$.buyer]] as const).map(([who, n]) => (
              <p key={who}><span className="block text-ink-2">{who}</span><span className="figure font-semibold">{n === undefined ? '…' : `${amount(n)} USDC`}</span></p>
            ))}
          </div>
        )}
        {!now && (
          <section className="mt-8 border-l-4 border-ok bg-ok-wash px-5 py-5" aria-labelledby="after">
            <h2 id="after" className="font-sans! text-[1.25rem]! leading-snug! font-semibold!">That was the whole register</h2>
            <p className="mt-2 max-w-[60ch]">
              {hashes} transactions and one refusal in {Math.round(seconds)} seconds. Financier A paid {amount(receipt.current!.advance)} USDC and got {amount(receipt.current!.owed)} USDC back. Financier B lost nothing.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link className="btn" href={`/explorer?key=${key}`}>See its record</Link>
              <Link className="btn btn-line" href="/build">Add the check to your contract</Link>
              <button type="button" className="btn btn-line" onClick={restart}>Start again</button>
            </div>
          </section>
        )}
        <p className="mt-6 max-w-[64ch] text-[0.95rem] text-ink-2">
          What if the financiers have no shared register? <Link className="link" href="/twice">Sell one invoice to two lending apps</Link>, first without it and then with it.
        </p>
        <p className="mt-3 max-w-[64ch] text-[0.95rem] text-ink-2">
          Do you finance invoices? <Link className="link" href="/#your-own">Check a real Indian e-invoice of your own</Link> or <Link className="link" href="/check">a whole pile</Link>, and <a className="link" href="https://github.com/Prashant-thakur77/pledge/issues/new?template=i-finance-invoices.yml">tell us how you check one today</a>. It is five questions, on a public page.
        </p>
        <p className="mt-3 max-w-[64ch] text-[0.95rem] text-ink-2">
          The accounts are keys made in this browser. To play one part at length, with a passkey or your own wallet, use the <Link className="link" href="/seller">seller</Link>, <Link className="link" href="/factor">financier</Link> or <Link className="link" href="/buyer">buyer</Link> desk.
        </p>
      </div>

      <aside aria-labelledby="slip" className="sheet lg:sticky lg:top-32">
        <div className="flex items-start justify-between gap-4 px-5 pt-5">
          <div>
            <h2 id="slip" className="tag text-[0.72rem]! leading-normal!">The record in the register</h2>
            <p className="figure mt-3 text-[2rem] leading-none font-semibold [font-stretch:110%]">{record ? money(record.face, record.currency) : paper ? money(paper.face, 'INR') : <span className="text-ink-2">Nothing yet</span>}</p>
            {paper && !record && <p className="mt-2 text-[0.9rem] text-ink-2">Signed, and not in the register yet.</p>}
          </div>
          {key || paper ? <Seal id={key ?? toHex(paper!.key)} size={92} /> : <div className="size-[92px] rounded-full border border-dashed border-ink/40" aria-hidden="true" />}
        </div>
        <dl className="mt-4 grid grid-cols-[6.5rem_1fr] gap-y-2 px-5 text-[0.95rem]" aria-live="polite">
          <dt className="text-ink-2">Status</dt><dd>{record ? <StatusChip key={record.status} status={record.status} animate={record.status === Status.Pledged} /> : 'Not registered'}</dd>
          <dt className="text-ink-2">Proof</dt><dd>{record ? <LevelChip level={record.level} test={record.test_key} /> : 'None'}</dd>
          <dt className="text-ink-2">Owner</dt><dd>{record?.owner ? 'Financier A' : 'Nobody'}</dd>
          <dt className="text-ink-2">Owed</dt><dd className="figure">{record?.owner ? `${amount(record.owed - record.paid)} USDC` : '0.00 USDC'}</dd>
          <dt className="text-ink-2">Key</dt><dd>{key ? <Link className="link mono" href={`/explorer?key=${key}`}>{key.slice(0, 12)}…</Link> : '…'}</dd>
        </dl>
        <div className="perf-x mt-5" aria-hidden="true" />
        <div className="px-5 pt-4 pb-5">
          <h2 className="tag text-[0.72rem]! leading-normal!">Who has the money</h2>
          <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-1.5" aria-live="polite">
            {([['Seller', money$.seller], ['Financier A', money$.factor], ['Buyer', money$.buyer]] as const).map(([who, n]) => (
              <div key={who} className="contents"><dt>{who}</dt><dd className="figure text-right font-semibold">{n === undefined ? '…' : `${amount(n)} USDC`}</dd></div>
            ))}
          </dl>
          <p className="mt-3 text-[0.9rem] text-ink-2">Test USDC from a demo treasury. The network fees are paid for you.</p>
        </div>
      </aside>
    </div>
  );
}
