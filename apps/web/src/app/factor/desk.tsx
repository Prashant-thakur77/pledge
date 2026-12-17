'use client';
import { Level, Status, fromHex } from '@pledge/sdk';
import type { Wallet } from '@pledge/wallet';
import { useEffect, useState } from 'react';
import { WithAccount } from '@/components/account';
import { InvoiceLine } from '@/components/invoice-line';
import { SimilarInvoices } from '@/components/similar';
import { Mock, Notice, TaskButton, useTask } from '@/components/ui';
import { LEVELS, amount, money, parseAmount } from '@/lib/format';
import { type Row, type Similar, get, useApi } from '@/lib/records';
import { type Session, act, useSession } from '@/lib/session';
import type { Receipt } from '@/lib/contract';

/** How many invoices a list shows at first. */
const FIRST = 8;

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

/** The load tests left hundreds of offers. They are in the explorer, not here. One invoice is kept free for the home page. */
function useOffers(s: Session) {
  const queue = useApi<{ records: Row[] }>('/api/records?offered=1&visitors=1&limit=50', 8);
  return { offers: queue.data?.records.filter((r) => r.key !== s.config.showcase?.free.key), reload: queue.reload };
}

/** What is on offer, for visitors without an account. */
function Preview({ s }: { s: Session }) {
  const { offers } = useOffers(s);
  const taken = useApi<{ records: Row[] }>('/api/records?status=1,2&visitors=1&limit=4', 15);
  return (
    <>
      <section className="wrap mt-16" aria-labelledby="preview">
        <h2 id="preview">On offer now</h2>
        <p className="mt-3 max-w-[62ch] text-ink-2">Open an account above to finance one.</p>
        <div className="sheet rows mt-6">
          {offers?.length === 0 && <p className="px-5 py-6">Nothing at the moment. With an account you can ask the demo seller for one.</p>}
          {offers?.slice(0, 4).map((r) => <InvoiceLine key={r.key} row={r} />)}
        </div>
      </section>
      <section className="wrap mt-16" aria-labelledby="preview-taken">
        <h2 id="preview-taken">Already financed</h2>
        <p className="mt-3 max-w-[62ch] text-ink-2">The contract refuses these to everyone else.</p>
        <div className="sheet rows mt-6">{taken.data?.records.map((r) => <InvoiceLine key={r.key} row={r} />)}</div>
      </section>
    </>
  );
}

function Desk({ s, wallet, usdc, refresh }: { s: Session; wallet: Wallet; usdc: bigint; refresh: () => void }) {
  const [level, setLevel] = useState<number>(Level.GovSigned);
  const [message, setMessage] = useState<string>();
  const task = useTask();
  const [all, setAll] = useState(false);
  const queue = useOffers(s);
  const taken = useApi<{ records: Row[] }>('/api/records?status=1,2&visitors=1&limit=8', 15);
  const mine = useApi<{ records: Row[] }>(`/api/records?owner=${wallet.address}&limit=50`, 8);
  const offers = queue.offers?.filter((r) => r.level >= level);
  const others = taken.data?.records.filter((r) => r.owner !== wallet.address);
  const reload = () => { void queue.reload(); void taken.reload(); void mine.reload(); refresh(); };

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
        {message && <div className="mt-5"><Notice tone="good">{message}</Notice></div>}
        <div className="sheet rows mt-6">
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
          {offers?.slice(0, all ? undefined : FIRST).map((r) => (
            <InvoiceLine key={r.key} row={r}>
              <Take s={s} wallet={wallet} row={r} usdc={usdc} minLevel={level} done={(m) => { setMessage(m); reload(); }} />
            </InvoiceLine>
          ))}
        </div>
        {!all && offers && offers.length > FIRST && (
          <button type="button" className="btn btn-line mt-5" onClick={() => setAll(true)}>Show {offers.length - FIRST} more</button>
        )}
      </section>

      <section className="wrap mt-16" aria-labelledby="held">
        <h2 id="held">Yours</h2>
        <div className="sheet rows mt-6">
          {mine.data?.records.length === 0 && <p className="px-5 py-6">You have not financed anything yet.</p>}
          {mine.data?.records.map((r) => (
            <InvoiceLine key={r.key} row={r}>
              {(r.status === Status.Pledged || r.status === Status.PartiallyPaid) && <Holding s={s} wallet={wallet} row={r} done={reload} />}
            </InvoiceLine>
          ))}
        </div>
      </section>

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

function Take({ s, wallet, row, usdc, minLevel, done }: { s: Session; wallet: Wallet; row: Row; usdc: bigint; minLevel: number; done: (message: string) => void }) {
  const task = useTask();
  const [quote, setQuote] = useState<bigint>();
  const [text, setText] = useState('');
  const [exposure, setExposure] = useState<string>();
  const [similar, setSimilar] = useState<Similar[]>([]);
  const token = s.config.tokens.USDC;
  useEffect(() => {
    s.registry.quote_max_advance({ key: fromHex(row.key), token }).then((t) => {
      if (!t.result.isOk()) return;
      setQuote(t.result.unwrap());
      setText(amount(t.result.unwrap(), 7, 7).replace(/,/g, ''));
    }, () => undefined);
    get<{ exposure: Record<string, string> }>(`/api/seller/${row.seller}/exposure`).then(({ exposure: e }) =>
      setExposure(Object.entries(e).filter(([, v]) => v !== '0').map(([c, v]) => money(v, c)).join(', ') || 'none'), () => undefined);
    get<{ similar: Similar[] }>(`/api/records/${row.key}`).then((d) => setSimilar(d.similar ?? []), () => undefined);
  }, [s, row.key, row.seller, token]);
  const advance = parseAmount(text, 7);
  const take = async () => {
    const { value } = await act<Receipt>(s, wallet, 'pledge', { factor: wallet.address, key: fromHex(row.key), advance, token, min_level: minLevel });
    done(`Yours. ${amount(value.advance)} USDC went to the seller, and the buyer now owes you ${amount(value.owed)} USDC.`);
  };
  return (
    <div className="grid gap-3">
      <SimilarInvoices list={similar} />
      <p className="text-[0.95rem]">Seller&rsquo;s other unproven debts: <strong>{exposure ?? '…'}</strong>. Largest advance today: <strong className="figure">{quote ? `${amount(quote)} USDC` : '…'}</strong>.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="field"><span>Advance in USDC</span><input className="input figure w-44!" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} /></label>
        <TaskButton task={task} name="take" busyText="Taking it…" disabled={!advance || usdc === 0n} onRun={take}>Take it and pay</TaskButton>
        <button type="button" className="link min-h-11" onClick={() => quote && setText(amount(quote * 2n, 7, 7).replace(/,/g, ''))}>Try twice the amount</button>
      </div>
      {usdc === 0n && <p className="text-[0.95rem] text-ink-2">Get test USDC at the top of the page first.</p>}
      {task.error && <p role="alert" className="text-red">{task.error}</p>}
    </div>
  );
}

function Again({ s, wallet, row }: { s: Session; wallet: Wallet; row: Row }) {
  const task = useTask();
  return (
    <div className="flex flex-wrap items-center gap-4">
      <TaskButton task={task} name="again" busyText="Asking the contract…" className="btn btn-line btn-small" onRun={async () => {
        await act(s, wallet, 'pledge', { factor: wallet.address, key: fromHex(row.key), advance: BigInt(row.advance), token: row.token, min_level: 0 });
      }}>Finance it anyway</TaskButton>
      {task.error && <span role="alert" className="font-medium text-red">Refused. {task.error}</span>}
    </div>
  );
}

function Holding({ s, wallet, row, done }: { s: Session; wallet: Wallet; row: Row; done: () => void }) {
  const task = useTask();
  const [to, setTo] = useState('');
  return (
    <details>
      <summary className="link inline-flex min-h-11 items-center">Sell or close this position</summary>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <label className="field grow"><span>New owner&rsquo;s account</span><input className="input mono text-[0.85rem]!" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <TaskButton task={task} name="sell" busyText="Transferring…" className="btn btn-line" disabled={!/^[GC][A-Z2-7]{55}$/.test(to.trim())} onRun={async () => {
          await act(s, wallet, 'transfer_pledge', { owner: wallet.address, key: fromHex(row.key), new_owner: to.trim() });
          done();
        }}>Transfer it</TaskButton>
        <TaskButton task={task} name="close" busyText="Closing…" className="btn btn-line" onRun={async () => {
          if (!confirm('Close this position? The invoice can never be financed or paid here again.')) return;
          await act(s, wallet, 'release', { owner: wallet.address, key: fromHex(row.key) });
          done();
        }}>Close as settled elsewhere</TaskButton>
      </div>
      {task.error && <p role="alert" className="mt-2 text-red">{task.error}</p>}
    </details>
  );
}
