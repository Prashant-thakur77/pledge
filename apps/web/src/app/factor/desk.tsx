'use client';
import { Level, Status, fromHex } from '@pledge/sdk';
import type { Wallet } from '@pledge/wallet';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { WithAccount } from '@/components/account';
import { InvoiceLine } from '@/components/invoice-line';
import { SimilarInvoices } from '@/components/similar';
import { AddressHint, AmountHint, Done, FieldRow, Id, Mock, Notice, TaskButton, Unread, useTask } from '@/components/ui';
import { DISPUTED, LEVELS, STATUSES, amount, atMost, cost, day, moment, money, parseAmount, short, tidy } from '@/lib/format';
import { exact } from '@/lib/cover-math';
import { few } from '@/lib/few';
import { kept } from '@/lib/keep';
import { noteAddress } from '@/lib/note-address';
import { useOpenOffers } from '@/lib/offers';
import { ByBank } from './bank';
import { BuyerSeen } from './seen';
import { fromContract, useNamed, useRecent } from '@/lib/recent';
import { type Row, type Similar, get, useApi } from '@/lib/records';
import { onceMore, pause, saleTo } from '@/lib/play';
import { type Stay, useStay, useStaying } from '@/lib/stay';
import { type Session, act, byBank, canHold, explain, isAddress, onceOnly, useSession } from '@/lib/session';
import { address, bytes32, call, explainCover, explainNote, explainNotes, i128, putIn, read, takeOut } from '@/lib/market';
import type { Receipt } from '@/lib/contract';

/** How many invoices a list shows at first. */
const FIRST = 8;
const PAGE = 50;
/** How many older pages of offers are read at most. */
const OLDER = 5;
const OFFERS = `/api/records?offered=1&visitors=1&limit=${PAGE}`;

export function FactorDesk() {
  const { session } = useSession();
  return (
    <>
    <WithAccount desk="factor" wantsMoney why="The account pays the advance and receives the buyer’s payment." seal="/factor" steps={["Open an account and get test USDC.", "Pick an invoice on offer, at the level of proof you need.", "Take it. The lock and the advance are one transaction.", "If anyone else already holds it, the contract refuses and your money does not move."]}>
      {(s, wallet, account) => <Desk s={s} wallet={wallet} usdc={account.usdc} refresh={account.refresh} />}
    </WithAccount>
    {session && !session.wallets.factor && <Preview s={session} />}
    </>
  );
}

/** The register's own rules, asked once for all lines of the desk. */
const rules = new WeakMap<Session, Promise<{ advance_bps: number }>>();
function rulesOf(s: Session) {
  const asked = rules.get(s) ?? s.registry.config().then(({ result }) => result);
  rules.set(s, asked);
  asked.catch(() => rules.delete(s));
  return asked;
}

/** The load tests left hundreds of offers. They are in the explorer, not here. One invoice is kept free for the home page. */
function useOffers(s: Session) {
  const queue = useApi<{ records: Row[] }>(OFFERS, 8);
  const [older, setOlder] = useState<Row[][]>([]);
  const newest = queue.data?.records;
  const last = older.at(-1) ?? newest;
  const from = last?.length === PAGE && older.length < OLDER ? `${last.at(-1)!.registered_at},${last.at(-1)!.key}` : undefined;
  const newer = new Set(newest?.map((r) => r.key));
  const all = newest && [...newest, ...older.flat().filter((r) => !newer.has(r.key))];
  return {
    list: queue, offers: all?.filter((r) => r.key !== s.config.showcase?.free.key),
    reload: async () => { await queue.reload(); setOlder([]); },
    /** Where the next older page starts, if there is one, and how to add it. */
    from, add: (rows: Row[]) => setOlder((pages) => [...pages, rows]),
  };
}

/** Reads older offers while fewer than `wanted` of the listed ones can be taken. Offers made to somebody else cannot push the others out of sight. */
function useOlder({ from, add }: ReturnType<typeof useOffers>, open: { rows?: Row[]; asking: boolean }, wanted: number) {
  const short = !!from && !open.asking && !!open.rows && open.rows.length < wanted;
  useEffect(() => {
    if (!short) return;
    let here = true;
    get<{ records: Row[] }>(`${OFFERS}&before=${encodeURIComponent(from)}`).then(({ records }) => { if (here) add(records); }, () => undefined);
    return () => { here = false; };
    // `add` is new on every render and does the same each time.
  }, [short, from]);
}

/** What is on offer, for visitors without an account. */
function Preview({ s }: { s: Session }) {
  const queue = useOffers(s);
  const open = useOpenOffers(s, queue.offers, 4);
  useOlder(queue, open, 4);
  const offers = open.rows;
  const taken = useApi<{ records: Row[] }>('/api/records?status=1,2&visitors=1&limit=4', 15);
  return (
    <>
      <section className="wrap mt-16" aria-labelledby="preview">
        <h2 id="preview">On offer now</h2>
        <p className="mt-3 max-w-[62ch] text-ink-2">Open an account above to finance one.</p>
        <div className="sheet rows mt-6">
          <Unread of={queue.list} />
          {offers?.length === 0 && <p className="px-5 py-6">Nothing at the moment. With an account you can ask the demo seller for one.</p>}
          {offers?.map((r) => <InvoiceLine key={r.key} row={r} />)}
        </div>
      </section>
      <section className="wrap mt-16" aria-labelledby="preview-taken">
        <h2 id="preview-taken">Already financed</h2>
        <p className="mt-3 max-w-[62ch] text-ink-2">The contract refuses these to everyone else.</p>
        <div className="sheet rows mt-6"><Unread of={taken} />{taken.data?.records.map((r) => <InvoiceLine key={r.key} row={r} />)}</div>
      </section>
    </>
  );
}

function Desk({ s, wallet, usdc, refresh }: { s: Session; wallet: Wallet; usdc: bigint; refresh: () => void }) {
  const [level, setLevel] = useState<number>(Level.GovSigned);
  const [won, setWon] = useState<{ row: Row; text: string; hash: string }>();
  const [covered, setCovered] = useState<string>();
  const [handed, setHanded] = useState<{ text: string; hash: string }>();
  const [split, setSplit] = useState<string>();
  /** An invoice that this account just gave away, closed or claimed on, until the index knows it too. */
  const [gone, setGone] = useState<string>();
  const task = useTask();
  const [all, setAll] = useState(false);
  const queue = useOffers(s);
  const taken = useApi<{ records: Row[] }>('/api/records?status=1,2&visitors=1&limit=8', 15);
  const mine = useApi<{ records: Row[] }>(`/api/records?owner=${wallet.address}&limit=50`, 8);
  const recent = useRecent(s);
  const named = useNamed(recent.refresh);
  const known = recent.merge(queue.offers);
  // Whoever is sent here for one invoice must see it, whatever its proof is.
  const itsLevel = known?.find((r) => r.key === named)?.level;
  useEffect(() => { if (itsLevel !== undefined) setLevel((l) => Math.min(l, itsLevel)); }, [itsLevel]);
  const { rows: lines, stay } = useStay(s, known?.filter((r) => r.status === Status.Registered && r.offered > 0 && r.level >= level));
  const listed = lines?.filter((r) => r.key !== won?.row.key);
  const open = useOpenOffers(s, listed, all ? 50 : FIRST, wallet.address);
  useOlder(queue, open, FIRST);
  const { rows: offers, named: forMe, more, closed } = open;
  const others = taken.data?.records.filter((r) => r.owner !== wallet.address);
  // Whoever was sent here for an invoice that is no longer on offer should not have to look for it in vain.
  const sent = known?.find((r) => r.key === named && r.owner !== wallet.address && r.key !== won?.row.key && (r.status !== Status.Registered || !r.offered));
  const reload = () => { void queue.reload(); void taken.reload(); void mine.reload(); refresh(); };
  const held = mine.data?.records.filter((r) => r.key !== gone || !isHeld(r));
  const moved = mine.data && !mine.data.records.some((r) => r.key === gone && isHeld(r));
  useEffect(() => { if (moved) setGone(undefined); }, [moved]);

  return (
    <>
      <section className="wrap mt-12" aria-labelledby="queue">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 id="queue">On offer</h2>
          <label className="flex items-center gap-3"><span className="label">Lowest level you accept</span>
            <select className="input w-auto!" value={level} onChange={(e) => setLevel(Number(e.target.value))}>
              {[3, 2, 1, 0].map((l) => <option key={l} value={l}>L{l} {LEVELS[l]!.name}</option>)}
            </select></label>
        </div>
        {won && (
          <div className="mt-5 grid gap-3">
            <Done hash={won.hash} next={{ href: `/buyer?key=${won.row.key}`, text: 'Next: pay it as the buyer' }}>{won.text}</Done>
            <div className="sheet px-5 py-4"><p className="mb-3">Now try to finance the same invoice once more. Whoever asks, the contract refuses.</p><Again s={s} wallet={wallet} row={won.row} text="Try to finance it again" /></div>
          </div>
        )}
        {sent && <div className="mt-5"><Notice>The invoice you were sent to, <Link className="link mono" href={`/explorer?key=${sent.key}`}>{short(sent.key, 8)}</Link>, is not on offer now. Its state: {STATUSES[sent.status]}.</Notice></div>}
        <div className="sheet rows mt-6">
          <Unread of={queue.list} />
          {offers?.length === 0 && (
            <div className="px-5 py-6">
              <p>Nothing on offer at this level.</p>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <TaskButton task={task} name="offer" busyText="The demo seller is registering one…" onRun={async () => {
                  const r = await fetch('/api/demo/offer', { method: 'POST', body: '{}' });
                  const a = (await r.json()) as { success: boolean; error?: string };
                  if (!a.success) throw new Error(a.error);
                  await new Promise((done) => setTimeout(done, 6000));
                  await queue.reload();
                }}>Ask the demo seller for one</TaskButton><Mock />
              </div>
              {task.error && <p role="alert" className="mt-3 text-red">{task.error}</p>}
            </div>
          )}
          {queue.offers && !offers && <p className="px-5 py-6 text-ink-2" role="status">Asking the contract who each offer is for…</p>}
          {offers?.map((r) => (
            <InvoiceLine key={r.key} row={r} named={r.key === named}>
              <Take s={s} wallet={wallet} row={r} stay={stay} usdc={usdc} minLevel={level} named={forMe.has(r.key)} reload={queue.reload} done={(text, hash, advance) => { setWon({ row: { ...r, advance, token: s.config.tokens.USDC }, text, hash }); reload(); }} />
            </InvoiceLine>
          ))}
        </div>
        {!all && more > 0 && <button type="button" className="btn btn-line mt-5" onClick={() => setAll(true)}>Show {more} more</button>}
        {closed > 0 && <p className="mt-4 text-[0.95rem] text-ink-2">Not listed: {closed === 1 ? 'one offer that is' : `${closed} offers that are`} for another financier only, or too old.</p>}
      </section>

      <section className="wrap mt-16" aria-labelledby="held">
        <h2 id="held">Yours</h2>
        {s.config.cover && <TryCover s={s} taken={won?.row.key} reload={() => void queue.reload()} />}
        {handed && <div className="mt-5"><Done hash={handed.hash}>{handed.text}</Done></div>}
        {covered && <div className="mt-5"><Notice tone="good">{covered}</Notice></div>}
        <div className="sheet rows mt-6">
          <Unread of={mine} />
          {held?.length === 0 && <p className="px-5 py-6">You hold no invoice at the moment. Take one from the list above.</p>}
          {held?.map((r) => (
            <InvoiceLine key={r.key} row={r}>
              {isHeld(r) && <>
                <p><Link className="link inline-flex min-h-11 items-center" href={`/notice?key=${r.key}`}>Write to the buyer: who to pay now</Link></p>
                <Position s={s} wallet={wallet} row={r} covered={(m, claimed) => { setCovered(m); setHanded(undefined); if (claimed) setGone(r.key); reload(); }} handed={(text, hash, notes) => { setHanded({ text, hash }); setCovered(undefined); setGone(r.key); if (notes) setSplit(r.key); reload(); }} />
              </>}
              {r.status === Status.Disputed && <p className="max-w-[68ch] text-[0.95rem]">{DISPUTED}</p>}
            </InvoiceLine>
          ))}
        </div>
      </section>

      {s.config.notes && <Notes s={s} wallet={wallet} split={split} done={reload} />}

      {s.config.cover && <Underwrite s={s} wallet={wallet} usdc={usdc} done={reload} />}

      {others && others.length > 0 && (
        <section className="wrap mt-16" aria-labelledby="others">
          <h2 id="others">Held by others</h2>
          <p className="mt-3 max-w-[62ch] text-ink-2">Try to finance one of these. The contract refuses before your money moves, and the attempt appears in the explorer.</p>
          <div className="sheet rows mt-6">
            {others.map((r) => <InvoiceLine key={r.key} row={r}><Again s={s} wallet={wallet} row={r} /></InvoiceLine>)}
          </div>
        </section>
      )}
    </>
  );
}

/** Taken, and not paid in full. */
const isHeld = (r: Row) => r.status === Status.Pledged || r.status === Status.PartiallyPaid;

/** The exchange rate behind a debt: units of the invoice's currency for one USDC. */
const perUsdc = (face: string, owed: bigint) => (Number(face) / 100 / (Number(owed) / 1e7)).toFixed(2);
const percentOver = (more: bigint, less: bigint) => `${(Number(more - less) / Number(less) * 100).toFixed(1)}%`;

function Take({ s, wallet, row, stay, usdc, minLevel, named, reload, done }: {
  s: Session; wallet: Wallet; row: Row; stay: Stay; usdc: bigint; minLevel: number; named: boolean; reload: () => Promise<void>; done: (text: string, hash: string, advance: string) => void;
}) {
  const task = useTask();
  const bank = useTask();
  const failed = task.error ? task : bank;
  useStaying(stay, row.key, !!(task.busy || bank.busy || failed.error));
  const [quote, setQuote] = useState<bigint>();
  /** What the buyer will owe whoever takes the invoice now. */
  const [owed, setOwed] = useState<bigint>();
  const [share, setShare] = useState<number>();
  const [text, setText] = useState('');
  const [exposure, setExposure] = useState<string>();
  // Undefined until the service answered, false if it did not.
  const [similar, setSimilar] = useState<Similar[] | false>();
  const token = s.config.tokens.USDC;
  useEffect(() => {
    Promise.all([s.registry.quote_max_advance({ key: fromHex(row.key), token }), rulesOf(s)]).then(([{ result }, rules]) => {
      if (!result.isOk()) return;
      const most = result.unwrap();
      setQuote(most);
      setOwed((most * 10_000n) / BigInt(rules.advance_bps));
      setShare(rules.advance_bps / 100);
      const start = tidy(most);
      setText(amount(start, 7, start % 100_000n ? 7 : 2).replace(/,/g, ''));
    }, () => undefined);
    get<{ exposure: Record<string, string> }>(`/api/seller/${row.seller}/exposure`).then(({ exposure: e }) =>
      setExposure(Object.entries(e).filter(([, v]) => v !== '0').map(([c, v]) => money(v, c)).join(', ') || 'none'), () => undefined);
    get<{ similar: Similar[] }>(`/api/records/${row.key}`).then((d) => setSimilar(d.similar ?? []), () => setSimilar(false));
  }, [s, row.key, row.seller, token]);
  const advance = parseAmount(text, 7);
  const days = row.due ? Math.ceil(row.due / 86_400 - Date.now() / 86_400_000) : 0;
  const take = (units: bigint | undefined) => async () => {
    const key = fromHex(row.key);
    const { value, hash } = await onceMore(2, () => saleTo(s, key, wallet.address), () =>
      act<Receipt>(s, wallet, 'pledge', { factor: wallet.address, key, advance: units, token, min_level: minLevel }));
    done(`Yours. ${atMost(value.advance)} USDC went to the seller, and the buyer now owes you ${amount(value.owed)} USDC.`, hash, String(value.advance));
  };
  if (row.status !== Status.Registered && row.owner !== wallet.address && !task.busy && !bank.busy) return (
    <div className="grid gap-1">
      {failed.error && <p role="alert" className="text-red">{failed.refused && 'Refused. '}{failed.error}</p>}
      <p className="text-[0.95rem]">{isHeld(row) ? 'Another financier holds this invoice now.' : 'This invoice is no longer on offer.'}</p>
    </div>
  );
  return (
    <div className="grid gap-3">
      {similar === false
        ? <p role="alert" className="text-[0.95rem] text-red">Nobody could check now whether another invoice stands for the same sale. Reload the page before you pay.</p>
        : similar && <SimilarInvoices list={similar} />}
      <p className="text-[0.95rem]">Seller <Id value={row.seller} kind={row.seller.startsWith('C') ? 'contract' : 'account'} />, with other unproven debts here: <strong>{exposure ?? '…'}</strong>. <BuyerSeen s={s} buyer={row.buyer_ref} /></p>
      <p className="text-[0.95rem]">Largest advance today: <strong className="figure">{quote ? `${atMost(quote)} USDC` : '…'}</strong>{quote && owed && share && <>, {share}% of the invoice{row.currency !== 'USD' && <> at {perUsdc(row.face, owed)} {row.currency} for 1 USDC{row.currency === 'INR' && <> <Mock>MOCK rate</Mock></>}</>}</>}.</p>
      <FieldRow>
        <label className="field"><span>Advance in USDC</span><input className="input figure w-44!" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} /></label>
        <TaskButton task={task} name="take" busyText="Taking it…" disabled={!advance || usdc === 0n} onRun={take(advance)}>Take it and pay</TaskButton>
        <TaskButton task={task} name="twice" busyText="Asking the contract…" className="link flex min-h-11 items-center gap-2" disabled={!quote} onRun={take(quote && quote * 2n)}>Try twice the amount</TaskButton>
        <AmountHint text={text} decimals={7} />
      </FieldRow>
      {advance && owed && advance <= owed && (
        <p className="text-[0.95rem]">You pay <strong className="figure">{atMost(advance)} USDC</strong>, and the buyer owes you <strong className="figure">{amount(owed)} USDC</strong>
          {days > 0 && row.due ? <> on {day(row.due)}: {percentOver(owed, advance)} more, in {days} {days === 1 ? 'day' : 'days'}</> : `: ${percentOver(owed, advance)} more`}. A real lender would give most of that difference back to the seller, <Link className="link" href="/twice">as this example app does</Link>.</p>
      )}
      <details>
        <summary className="link min-h-11 w-fit cursor-pointer content-center">Before you pay: what the contract cannot tell you</summary>
        <ul className="mt-1 grid max-w-[68ch] list-disc gap-1.5 pl-5 text-[0.95rem]">
          <li>Whether the sale happened. The government signs what the seller reports, so ask the buyer.</li>
          <li>Whether the seller cancelled it at the government&rsquo;s portal on the first day. Its QR code stays valid. Ask the seller to show it to you there.</li>
          <li>Whether this buyer pays on time. See <Link className="link" href={`/explorer?key=${row.key}#payment-record`}>what the ledger has seen of this buyer</Link>.</li>
        </ul>
      </details>
      <ByBank s={s} wallet={wallet} row={row} task={bank} named={named} advance={advance} owed={owed} minLevel={minLevel} reload={reload} done={done} />
      {usdc === 0n && <p className="text-[0.95rem] text-ink-2">Your test USDC is on its way. If it does not come, ask for it at the top of the page.</p>}
      {task.error && <p role="alert" className="text-red">{task.refused && 'Refused. '}{task.error}</p>}
    </div>
  );
}

function Again({ s, wallet, row, text = 'Finance it anyway' }: { s: Session; wallet: Wallet; row: Row; text?: string }) {
  const task = useTask();
  return (
    <div className="flex flex-wrap items-center gap-4">
      <TaskButton task={task} name="again" busyText="Asking the contract…" className="btn btn-line btn-small" onRun={async () => {
        await act(s, wallet, 'pledge', { factor: wallet.address, key: fromHex(row.key), advance: BigInt(row.advance), token: row.token, min_level: 0 });
      }}>{text}</TaskButton>
      {task.error && <span role="alert" className="font-medium text-red">{task.refused && 'Refused. '}{task.error}</span>}
    </div>
  );
}

type Covered = (message: string, /** True if the pool holds the invoice now. */ claimed?: boolean) => void;
type Handed = (text: string, hash: string, /** True if it was split into notes. */ notes?: boolean) => void;

/** What the holder of an open invoice can do with it. */
function Position({ s, wallet, row, covered, handed }: { s: Session; wallet: Wallet; row: Row; covered: Covered; handed: Handed }) {
  const [insured, setInsured] = useState(false);
  return (
    <>
      {s.config.cover && row.token === s.config.tokens.USDC && <CoverActions s={s} wallet={wallet} row={row} unseen={byBank(s.config, row)} insured={setInsured} done={covered} />}
      <Holding s={s} wallet={wallet} row={row} insured={insured} done={handed} />
    </>
  );
}

function Holding({ s, wallet, row, insured, done }: { s: Session; wallet: Wallet; row: Row; insured: boolean; done: Handed }) {
  const task = useTask();
  const [to, setTo] = useState('');
  return (
    <details>
      <summary className="link inline-flex min-h-11 items-center">Sell, split or close this position</summary>
      <p className="mt-1 max-w-[68ch] text-[0.95rem] text-ink-2">Handing it over moves no money here, so agree on the price with the new owner first.
        {insured && <strong className="text-ink"> Your cover ends if you hand this invoice over, split it or close it.</strong>}</p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="field grow"><span>New owner&rsquo;s account</span><input className="input mono text-[0.85rem]!" value={to} onChange={(e) => setTo(e.target.value)} spellCheck={false} autoComplete="off" /></label>
        <TaskButton task={task} name="sell" busyText="Transferring…" className="btn btn-line" disabled={!isAddress(to.trim())} onRun={async () => {
          const owner = to.trim();
          if (row.token && !await canHold(s, row.token, owner)) throw new Error('That account cannot receive USDC, so the buyer could never pay it. Nothing was sent.');
          const { hash } = await act(s, wallet, 'transfer_pledge', { owner: wallet.address, key: fromHex(row.key), new_owner: owner });
          done(`Handed over to ${short(owner)}. The buyer’s payment now goes there.`, hash);
        }}>Transfer it</TaskButton>
        {s.config.notes && <TaskButton task={task} name="notes" busyText="Making the notes…" className="btn btn-line" onRun={async () => {
          const { hash } = await call(s, wallet, s.config.notes!, 'issue', [address(wallet.address), bytes32(row.key)], explainNotes);
          done('Split into notes, one for each USDC still owed. They are in the list “Your notes” below.', hash, true);
        }}>Split it into notes</TaskButton>}
        <TaskButton task={task} name="close" busyText="Closing…" className="btn btn-line" onRun={async () => {
          if (!confirm('Close this position? The invoice can never be financed or paid here again.')) return;
          const { hash } = await act(s, wallet, 'release', { owner: wallet.address, key: fromHex(row.key) });
          done('Closed. Nobody can finance or pay this invoice here again.', hash);
        }}>Close as settled elsewhere</TaskButton>
        <AddressHint text={to} />
      </div>
      {task.error && <p role="alert" className="mt-2 text-red">{task.error}</p>}
    </details>
  );
}

/** `state` is 0 while open, 1 once claimed, 2 once ended. */
interface Cover { holder: string; covered: bigint; premium: bigint; rate_bps: number; due: bigint; state: number }
interface Quote { covered: bigint; premium: bigint; rate_bps: number }
const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}%`;
const LEDGER_LAG = 20;

/** Explains cover, and has the demo seller offer an invoice that falls due in minutes, so a claim can be tried. */
function TryCover({ s, taken, reload }: { s: Session; /** The invoice this account took last. */ taken?: string; reload: () => void }) {
  const task = useTask();
  const [made, setMade] = useState<string>();
  return (
    <div className="mt-4 max-w-[62ch]">
      <p className="text-ink-2">
        You can insure an invoice you hold against the buyer not paying. The <Link className="link" href="/market#cover">cover pool</Link> prices
        it from the buyer&rsquo;s payment record on the ledger. If the buyer has not paid a minute after the due date, claim: the pool pays you and takes the invoice over.
      </p>
      {s.config.demo && <div className="mt-3 flex flex-wrap items-center gap-3">
        <TaskButton task={task} name="soon" busyText="The demo seller is registering one…" className="btn btn-line" onRun={async () => {
          setMade(undefined);
          const r = await fetch('/api/demo/offer', { method: 'POST', body: JSON.stringify({ soon: true }) });
          const a = (await r.json()) as { success: boolean; error?: string; key?: string };
          if (!a.success) throw new Error(a.error);
          await new Promise((wait) => setTimeout(wait, 6000));
          reload();
          setMade(a.key);
        }}>Get an invoice due in 3 minutes, to try a claim</TaskButton><Mock />
      </div>}
      {made && made !== taken && <p className="mt-2" role="status">Invoice <Link className="link mono" href={`/explorer?key=${made}`}>{short(made, 8)}</Link> is on offer above. Take it, insure it here, and claim once it is overdue.</p>}
      {task.error && <p role="alert" className="mt-2 text-red">{task.error}</p>}
    </div>
  );
}

/** Insure an invoice this account holds, or claim on its cover once the buyer is late. */
function CoverActions({ s, wallet, row, unseen, insured, done }: {
  s: Session; wallet: Wallet; row: Row; /** The register did not see the advance paid. */ unseen: boolean;
  /** Told whether this account has open cover on the invoice. */ insured: (open: boolean) => void; done: Covered;
}) {
  const pool = s.config.cover!;
  const task = useTask();
  const [state, setState] = useState<{ cover?: Cover; quote?: Quote; refused?: string; wait: number; open: number; closing: number }>();
  const [now, setNow] = useState(() => Date.now() / 1000);
  const load = useCallback(async () => {
    const key = [bytes32(row.key)];
    const [cover, quote, rules] = await Promise.all([
      read<Cover | undefined>(s, pool, 'cover', key),
      read<Quote>(s, pool, 'quote', key, explainCover).then((quote) => ({ quote, refused: undefined }), (e) => ({ quote: undefined, refused: explain(e) })),
      read<{ wait: bigint; claim_window: bigint; closing: bigint }>(s, pool, 'rules'),
    ]);
    setState({ cover: cover ?? undefined, ...quote, wait: Number(rules.wait), open: Number(rules.claim_window), closing: Number(rules.closing) });
  }, [s, pool, row.key]);
  useEffect(() => { void load().catch(() => setState(undefined)); }, [load]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now() / 1000), 1000); return () => clearInterval(t); }, []);
  const held = state?.cover?.holder === wallet.address && state.cover.state === 0;
  useEffect(() => { insured(held); }, [insured, held]);
  if (!state) return null;
  const { cover, quote, refused, wait, open, closing } = state;
  const me = address(wallet.address);

  if (cover && held) {
    // Ledger time trails this clock by a few seconds, and the contract goes by ledger time.
    const opens = Number(cover.due) + wait + LEDGER_LAG;
    const left = Math.ceil(opens - now);
    return (
      <div className="grid gap-2">
        <p className="text-[0.95rem]">Insured: the pool pays up to <strong className="figure">{amount(cover.covered)} USDC</strong> if the buyer does not pay. You paid {cost(cover.premium)} USDC ({pct(cover.rate_bps)}).</p>
        <div className="flex flex-wrap items-center gap-3">
          <TaskButton task={task} name="claim" busyText="Claiming…" className="btn btn-small" disabled={left > 0} onRun={async () => {
            const { value } = await call<bigint>(s, wallet, pool, 'claim', [me, bytes32(row.key)], explainCover);
            done(`Claimed. ${amount(value)} USDC came to your account, and the pool now holds the invoice. If the buyer pays late, the money goes to the pool.`, true);
          }}>Claim the cover</TaskButton>
          <span className="text-ink-2" role="status">{left > 0 ? `A claim opens ${left > 86_400 ? `on ${day(opens)}` : left > 7200 ? `in ${Math.ceil(left / 3600)} hours` : left > 120 ? `in ${Math.ceil(left / 60)} minutes` : `in ${left} seconds`}, if the buyer has not paid.` : `The buyer is late. You can claim until ${moment(new Date((opens + open) * 1000).toISOString())}.`}</span>
        </div>
        {task.error && <p role="alert" className="text-red">{task.error}</p>}
      </div>
    );
  }
  // Cover that ended without a claim may be bought again.
  if (cover && cover.state !== 2) return null;
  if (unseen) return <p className="text-[0.95rem] text-ink-2">No cover on this one. The pool insures an advance, and the register did not see this one paid.</p>;
  // The quote does not look at the date. The sale does.
  if (row.due && now + closing >= row.due) return <p className="text-[0.95rem] text-ink-2">No cover on this one. {explainCover(7)?.message}</p>;
  if (!quote) return refused ? <p className="text-[0.95rem] text-ink-2">No cover on this one. {refused}</p> : null;
  return (
    <div className="grid gap-2">
      <p className="text-[0.95rem]">Insure it: the pool pays up to <strong className="figure">{amount(quote.covered)} USDC</strong> of your advance if the buyer does not pay, for <strong className="figure">{cost(quote.premium)} USDC</strong> now, a rate of {pct(quote.rate_bps)} set by this buyer&rsquo;s record.</p>
      <div className="flex flex-wrap items-center gap-3">
        <TaskButton task={task} name="insure" busyText="Insuring…" className="btn btn-line" onRun={async () => {
          await call(s, wallet, pool, 'buy', [me, bytes32(row.key), i128(quote.premium)], explainCover);
          await load();
          done(`Insured for ${cost(quote.premium)} USDC.`);
        }}>Insure it</TaskButton>
      </div>
      {task.error && <p role="alert" className="text-red">{task.error}</p>}
    </div>
  );
}

/** Put money into the cover pool, which earns its premiums and pays its claims, and take out what is not set aside. */
function Underwrite({ s, wallet, usdc, done }: { s: Session; wallet: Wallet; usdc: bigint; done: () => void }) {
  const pool = s.config.cover!;
  const task = useTask();
  const [text, setText] = useState('');
  const [notice, setNotice] = useState<string>();
  const [state, setState] = useState<{ cash: bigint; reserved: bigint; worth: bigint; free: bigint; freeUsdc: bigint }>();
  const units = parseAmount(text, 7);
  const load = useCallback(async () => {
    const me = address(wallet.address);
    const [cash, reserved, shares, free] = await Promise.all([
      read<bigint>(s, pool, 'total_assets'), read<bigint>(s, pool, 'reserved'),
      read<bigint>(s, pool, 'balance', [me]), read<bigint>(s, pool, 'max_redeem', [me]),
    ]);
    const value = (n: bigint) => (n > 0n ? read<bigint>(s, pool, 'convert_to_assets', [i128(n)]) : Promise.resolve(0n));
    const [worth, freeUsdc] = await Promise.all([value(shares), value(free)]);
    setState({ cash, reserved, worth, free, freeUsdc });
  }, [s, pool, wallet.address]);
  useEffect(() => { void load().catch(() => setState(undefined)); }, [load]);
  const changed = (message: string) => { setNotice(message); setText(''); void load(); done(); };
  return (
    <section className="wrap mt-16" aria-labelledby="underwrite">
      <h2 id="underwrite">Underwrite cover</h2>
      <p className="mt-3 max-w-[62ch] text-ink-2">
        The cover pool&rsquo;s money comes from underwriters. Premiums add to it and claims take from it, and each underwriter holds a share.
        Money set aside for open cover stays in until that cover ends.
      </p>
      {notice && <div className="mt-5"><Notice tone="good">{notice}</Notice></div>}
      {state && (
        <dl className="mt-6 grid max-w-2xl gap-x-8 gap-y-3 border-t-2 border-ink pt-4 sm:grid-cols-2">
          <div><dt className="head">In the pool</dt><dd className="figure text-[1.1rem]">{amount(state.cash)} USDC</dd></div>
          <div><dt className="head">Set aside for open cover</dt><dd className="figure text-[1.1rem]">{amount(state.reserved)} USDC</dd></div>
          <div><dt className="head">Your share is worth</dt><dd className="figure text-[1.1rem]">{amount(state.worth)} USDC</dd></div>
          <div><dt className="head">You can take out now</dt><dd className="figure text-[1.1rem]">{atMost(state.freeUsdc)} USDC</dd></div>
        </dl>
      )}
      <FieldRow className="mt-5">
        <label className="field"><span>Amount in USDC</span><input className="input figure w-32!" inputMode="decimal" value={text} placeholder={atMost(usdc < 50_000_000n ? usdc : 50_000_000n)} onChange={(e) => setText(e.target.value)} /></label>
        <TaskButton task={task} name="deposit" busyText="Putting it in…" className="btn btn-line" disabled={!units || units > usdc} onRun={async () => {
          await putIn(s, wallet, pool, units!, explainCover);
          changed(`Put ${amount(units!)} USDC into the cover pool.`);
        }}>Put it in</TaskButton>
        {state && state.free > 0n && <TaskButton task={task} name="redeem" busyText="Taking it out…" className="btn btn-small" onRun={async () => {
          changed(`Took out ${amount(await takeOut(s, wallet, pool, state.free, explainCover))} USDC.`);
        }}>Take out what is free</TaskButton>}
        <AmountHint text={text} decimals={7} most={usdc} />
      </FieldRow>
      {task.error && <p role="alert" className="mt-3 text-red">{task.error}</p>}
    </section>
  );
}

interface Held { row: Row; note: string; mine: bigint; supply: bigint; cash: bigint }

/** Where the browser keeps the invoices whose notes an account holds: the list of the newest invoices soon leaves them behind. */
const notedIn = (s: Session, account: string) => `pledge.${s.config.registry.slice(0, 8)}.notes.${account}`;

/** Notes this account holds. A note owns its invoice in the register, so the invoice's owner is the note. */
function Notes({ s, wallet, split, done }: { s: Session; wallet: Wallet; /** The invoice that this account split last. */ split?: string; done: () => void }) {
  const owned = useApi<{ records: Row[] }>('/api/records?status=1,2,3,4,5,6&visitors=1&limit=100', 15);
  const [held, setHeld] = useState<Held[]>();
  /** The invoice just split, until its notes are found. */
  const wanted = useRef<string>(undefined);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<string>();
  /** Notes of which this account held none, and when that was read. */
  const none = useRef(new Map<string, number>());
  // Kept here, not in the note's row: redeeming every note removes the row.
  const [notice, setNotice] = useState<string>();
  const load = useCallback(async () => {
    const name = notedIn(s, wallet.address);
    const known = [...new Set([wanted.current, ...(kept.get(name) ?? '').split(',')])].filter((key) => !!key) as string[];
    const own = await Promise.all(known.map((key) => fromContract(s, key)));
    const rows = [...own.filter((r) => r !== undefined), ...(owned.data?.records ?? []).filter((r) => !known.includes(r.key))];
    const found = await few(rows.filter((r) => r.owner?.startsWith('C') && r.owner === noteAddress(s.config.notes!, r.key, s.config.passphrase)), async (row) => {
      const note = row.owner!;
      const asked = `${note}.${wallet.address}`;
      if (!known.includes(row.key) && Date.now() - (none.current.get(asked) ?? 0) < 60_000) return undefined;
      const mine = await read<bigint>(s, note, 'balance', [address(wallet.address)]);
      if (mine === 0n) { none.current.set(asked, Date.now()); return undefined; }
      const [cash, supply] = await read<[bigint, bigint, unknown]>(s, note, 'backing');
      return { row, note, mine, supply, cash };
    });
    const all = found.filter((h): h is Held => !!h);
    kept.set(name, all.map((h) => h.row.key).join());
    setHeld(all);
    return all;
  }, [s, wallet.address, owned.data]);
  const newest = useRef(load);
  useEffect(() => { newest.current = load; }, [load]);
  // The ledger has the notes at once, but the server that is asked may be a ledger behind.
  useEffect(() => {
    if (!split) return;
    let here = true;
    wanted.current = split;
    setLooking(true);
    void (async () => {
      for (let i = 0; i < 6 && here; i++) {
        if (i) await pause(2_000);
        if ((await newest.current().catch(() => [])).some((h) => h.row.key === split)) break;
      }
      if (here) { wanted.current = undefined; setLooking(false); }
    })();
    return () => { here = false; };
  }, [split]);
  // Not an empty list: "you hold no notes" must not follow from silence.
  const look = useCallback(() => load().then(() => setError(undefined), (e) => setError(explain(e))), [load]);
  useEffect(() => { if (owned.data) void look(); }, [owned.data, look]);
  const changed = (message: string, after: Held) => {
    setNotice(message);
    // At once from what the step did. The server that is asked may be a ledger behind.
    setHeld((all) => all?.map((h) => (h.note === after.note ? after : h)).filter((h) => h.mine > 0n));
    setTimeout(() => void owned.reload(), 4_000);
    done();
  };
  return (
    <section className="wrap mt-16" aria-labelledby="notes">
      <h2 id="notes">Your notes</h2>
      <p className="mt-3 max-w-[62ch] text-ink-2">Split an invoice you hold into notes, one for each unit still owed, and hand some on. When the buyer pays, each holder redeems a share of what came in.</p>
      {notice && <div className="mt-5"><Notice tone="good">{notice}</Notice></div>}
      <div className="sheet rows mt-6">
        <Unread of={{ data: held, error: owned.error ?? error }} />
        {held === undefined && !owned.error && !error && <p className="px-5 py-6 text-ink-2">Looking for notes you hold…</p>}
        {looking && held && <p className="px-5 py-6 text-ink-2" role="status">Looking for your new notes…</p>}
        {!looking && held?.length === 0 && <p className="px-5 py-6">You hold no notes. Open &ldquo;Sell, split or close this position&rdquo; on an invoice above to make some.</p>}
        {held?.map((h) => (
          <InvoiceLine key={h.note} row={h.row}><NoteActions s={s} wallet={wallet} held={h} done={changed} /></InvoiceLine>
        ))}
      </div>
    </section>
  );
}

function NoteActions({ s, wallet, held, done }: { s: Session; wallet: Wallet; held: Held; done: (message: string, after: Held) => void }) {
  const task = useTask();
  const [to, setTo] = useState('');
  const [text, setText] = useState('');
  const shown = (n: bigint) => (n > 0n && n < 100_000n ? exact(n) : amount(n));
  // Someone who types the rounded number that stands above the field means all of them.
  const units = !text.trim() || text.trim() === shown(held.mine) ? held.mine : parseAmount(text, 7);
  const me = address(wallet.address);
  return (
    <div className="grid gap-3">
      <p className="text-[0.95rem]">You hold <strong className="figure">{shown(held.mine)}</strong> of <span className="figure">{shown(held.supply)}</span> notes. Paid into the note so far: <strong className="figure">{amount(held.cash)} USDC</strong>.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="field"><span>Notes</span><input className="input figure w-28!" inputMode="decimal" value={text} placeholder="All" onChange={(e) => setText(e.target.value)} /></label>
        <label className="field grow"><span>Send to account</span><input className="input mono text-[0.85rem]!" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <TaskButton task={task} name="send" busyText="Sending…" className="btn btn-line" disabled={!units || !isAddress(to.trim())} onRun={async () => {
          await onceOnly(call(s, wallet, held.note, 'transfer', [me, address(to.trim()), i128(units!)], explainNote));
          // An empty number means all of them, so the address goes too.
          setTo('');
          setText('');
          done(`Sent ${shown(units!)} notes.`, { ...held, mine: held.mine - units! });
        }}>Send notes</TaskButton>
        <TaskButton task={task} name="redeem" busyText="Redeeming…" className="btn btn-small" disabled={!units} onRun={async () => {
          const { value } = await call<bigint>(s, wallet, held.note, 'redeem', [me, i128(units!)], explainNote);
          setText('');
          done(`Redeemed. ${shown(value)} USDC came to your account.`, { ...held, mine: held.mine - units!, supply: held.supply - units!, cash: held.cash - value });
        }}>Redeem</TaskButton>
        <AmountHint text={text} decimals={7} />
        <AddressHint text={to} />
      </div>
      {task.error && <p role="alert" className="text-red">{task.error}</p>}
    </div>
  );
}
