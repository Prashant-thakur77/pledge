'use client';
// One seller, one invoice, two lending apps. The visitor sells it to both: first
// to apps that keep only their own list, then to the same code with the register.
import { Jurisdiction, Status, fromHex, identifierHash, parseIndiaQr, toHex, utf8, type IndiaInvoice } from '@pledge/sdk';
import { CallError, type Wallet, postTo, send } from '@pledge/wallet';
import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Seal } from '@/components/seal';
import { Id, Mock, Notice, Spinner, TaskButton, Verdict, useTask } from '@/components/ui';
import { amount, money } from '@/lib/format';
import { address, bytes32, call, explainLender, i128, read } from '@/lib/market';
import { patiently, pause, player } from '@/lib/play';
import { type Session, balanceOf, registryCall, relay, useSession } from '@/lib/session';

type Round = 'alone' | 'shared';
type Spot = `${Round}-${0 | 1}`;
interface Sale { paid?: bigint; hash?: string; refusal?: string }
interface Paper { document: string; invoice: IndiaInvoice }
interface Share { fee: bigint; rest: bigint; owed: bigint; hash: string }

const NAMES = ['App A', 'App B'] as const;
const SPOTS: Spot[] = ['alone-0', 'alone-1', 'shared-0', 'shared-1'];
const TASKS = ['The invoice is signed with a TEST key', 'A throwaway account is open for you', 'The seller’s made-up tax number is linked to it', 'The register checked the signature and wrote the invoice down'];

export function Rounds(props: { recordedRefusal?: string; terms: { fee_percent_for_30_days: number } }) {
  const { session, error } = useSession();
  if (error) return <div className="wrap"><Notice tone="bad">{error} The recorded run is below.</Notice></div>;
  if (!session) return <div className="wrap flex items-center gap-2 text-ink-2"><Spinner />Connecting to the test network…</div>;
  if (!session.config.lenders) return <div className="wrap"><Notice>The two lending apps are not on this network. The recorded run is below.</Notice></div>;
  return <Game s={session} apps={session.config.lenders} {...props} />;
}

function Game({ s, apps, recordedRefusal, terms }: {
  s: Session; apps: NonNullable<Session['config']['lenders']>; recordedRefusal?: string; terms: { fee_percent_for_30_days: number };
}) {
  const task = useTask();
  const { USDC } = s.config.tokens;
  const [papers, setPapers] = useState<Paper[]>([]);
  /** How many of the four things that make an invoice ready are done. */
  const [ready, setReady] = useState(0);
  const [sales, setSales] = useState<Partial<Record<Spot, Sale>>>({});
  const [share, setShare] = useState<Share>();
  const [tills, setTills] = useState<Partial<Record<Spot, bigint>>>({});
  const [lost, setLost] = useState<{ deals: number; advanced: bigint }>();
  const seller = useRef<Wallet>(undefined);
  /** The invoice of the second round is registered while the first one is played, and the buyer's account opened during the second. */
  const second = useRef<Promise<unknown>>(undefined);
  const buyer = useRef<Promise<Wallet>>(undefined);

  const appOf = (spot: Spot) => apps[spot.slice(0, -2) as Round][Number(spot.slice(-1))]!;
  const look = useCallback(async () => {
    const found = await Promise.all(SPOTS.map((spot) => balanceOf(s, USDC, appOf(spot)).then((n) => [spot, n] as const, () => undefined)));
    setTills((t) => ({ ...t, ...Object.fromEntries(found.filter((f) => f !== undefined)) }));
    // In every round one, App B is the app that pays second.
    await read<{ deals: number; advanced: bigint }>(s, apps.alone[1], 'book').then(setLost, () => undefined);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, apps, USDC]);
  useEffect(() => { void look(); }, [look]);

  const register = async (me: Wallet, { document }: Paper) => patiently([18], () => send(s.net, me, registryCall(s, 'register', {
    seller: me.address, evidence: { tag: 'IndiaQr', values: [utf8(document)] }, due: BigInt(Math.floor(Date.now() / 1000) + 60 * 86_400),
  }), relay));

  const prepare = async () => {
    const r = await fetch('/api/demo/invoice', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ country: 'IN', total: 300 + Math.round(Math.random() * 15_000) / 100 }),
    });
    const made = (await r.json()) as { document: string; twin: string; identifier: string; error?: string };
    if (!r.ok) throw new Error(made.error ?? 'The service did not make an invoice.');
    const both = [made.document, made.twin].map((document) => ({ document, invoice: parseIndiaQr(document) }));
    setPapers(both);
    setReady(1);
    const me = seller.current ??= await player(s, 'seller', false);
    setReady(2);
    const id = identifierHash(fromHex(s.config.id_salt), made.identifier);
    await send(s.net, me, registryCall(s, 'bind', { account: me.address, jurisdiction: Jurisdiction.India, id }), postTo('/api/demo/bind', { identifier: made.identifier }));
    setReady(3);
    await register(me, both[0]!);
    setReady(4);
    // Whoever plays the second round finds out there if this failed.
    second.current = register(me, both[1]!);
    second.current.catch(() => undefined);
  };

  const openBuyer = () => (buyer.current ??= player(s, 'buyer', true).catch((e: unknown) => { buyer.current = undefined; throw e; }));

  const sell = (spot: Spot) => async () => {
    const me = seller.current!;
    const shared = spot.startsWith('shared');
    const { invoice } = papers[shared ? 1 : 0]!;
    if (shared && !sales['shared-0']) {
      openBuyer().catch(() => undefined);
      await second.current?.catch(() => { second.current = register(me, papers[1]!); return second.current; });
    }
    // One server may still show the invoice as free. The refusal must come from the register, not from a race.
    if (spot === 'shared-1') {
      for (let i = 0; i < 8; i++) {
        if ((await s.registry.record({ key: invoice.key })).result?.status === Status.Pledged) break;
        await pause(1000);
      }
    }
    try {
      const { value, hash } = await patiently([20], () =>
        call<bigint>(s, me, appOf(spot), 'sell', [address(me.address), bytes32(toHex(invoice.key)), i128(1n)], explainLender));
      setSales((all) => ({ ...all, [spot]: { paid: value, hash } }));
    } catch (e) {
      if (!(spot === 'shared-1' && e instanceof CallError && e.code === 2)) throw e;
      setSales((all) => ({ ...all, [spot]: { refusal: e.message } }));
    }
    void pause(1500).then(look);
  };

  const pay = async () => {
    const payer = await openBuyer();
    const { key } = papers[1]!.invoice;
    const { value: rest, hash } = await patiently([17], () =>
      call<bigint>(s, payer, apps.shared[0], 'pay', [address(payer.address), bytes32(toHex(key))], explainLender));
    const { owed } = (await s.registry.record({ key })).result!;
    setShare({ owed, rest, fee: owed - sales['shared-0']!.paid! - rest, hash });
    void pause(1500).then(look);
  };

  const again = () => { setPapers([]); setReady(0); setSales({}); setShare(undefined); second.current = undefined; };

  const next = ready < 4 ? undefined : SPOTS.find((spot) => !sales[spot]);
  const got = SPOTS.reduce((sum, spot) => sum + (sales[spot]?.paid ?? 0n), 0n) + (share?.rest ?? 0n);
  const twice = sales['alone-0']?.paid !== undefined && sales['alone-1']?.paid !== undefined ? sales['alone-0'].paid + sales['alone-1'].paid : undefined;
  const face = papers[0]?.invoice;

  const app = (spot: Spot): ReactNode => {
    const i = Number(spot.slice(-1)) as 0 | 1;
    const shared = spot.startsWith('shared');
    const sale = sales[spot];
    const taken = shared && sales['shared-0'];
    const bad = spot === 'alone-1';
    return (
      <div className="flex flex-col border border-rule bg-paper px-4 pt-4 pb-5" role="group" aria-label={`${NAMES[i]}, ${shared ? 'with' : 'without'} the register`}>
        <div className="flex items-baseline justify-between gap-3"><h3>{NAMES[i]}</h3><span className="text-[0.85rem]"><Id value={appOf(spot)} kind="contract" n={4} /></span></div>
        <dl className="mt-3 grid grid-cols-[6.2rem_1fr] gap-y-1 text-[0.95rem]">
          <dt className="text-ink-2">Its money</dt><dd className="figure">{tills[spot] === undefined ? '…' : `${amount(tills[spot])} USDC`}</dd>
          <dt className="text-ink-2">Its own list</dt><dd>{sale?.paid !== undefined ? 'Has this invoice' : 'Not on it'}</dd>
          {shared && <><dt className="text-ink-2">The register</dt><dd>{taken ? 'App A has it' : 'Nobody has it'}</dd></>}
        </dl>
        <div className="mt-4 grow" aria-live="polite">
          {sale?.paid !== undefined && (
            <p className={bad ? 'stamp' : ''}><Verdict ok={!bad}>{bad ? 'Paid you again' : 'Paid you'}</Verdict>
              <span className="mt-1.5 block"><strong className="figure">{amount(sale.paid)} USDC</strong>, <Id value={sale.hash!} kind="tx" n={4} /></span></p>
          )}
          {sale?.refusal && (
            <div className="stamp"><Verdict ok={false}>Refused</Verdict>
              <p className="mt-1.5 font-medium text-red">{sale.refusal}</p>
              <p className="mt-1 text-[0.92rem] text-ink-2">Its payment belongs to the same transaction, so its money stays.{recordedRefusal && <> A refusal that was forced onto the ledger is <a className="link" href={recordedRefusal} target="_blank" rel="noreferrer">recorded here</a>.</>}</p></div>
          )}
          {spot === next && <TaskButton task={task} name={spot} busyText="Selling…" onRun={sell(spot)}>{i ? `Sell it to ${NAMES[i]} too` : `Sell it to ${NAMES[i]}`}</TaskButton>}
          {spot === next && task.error && <div className="mt-3"><Notice tone="bad">{task.error} You can press the button again.</Notice></div>}
        </div>
      </div>
    );
  };

  const part = (n: number, title: string, about: ReactNode, open: boolean, body?: ReactNode) => (
    <li aria-current={open ? 'step' : undefined} className="px-5 py-6">
      <h2 className={`font-sans! text-[1.3rem]! leading-snug! ${open || body ? 'font-semibold!' : 'font-normal! text-ink-2'}`}>{n}. {title}</h2>
      <p className="mt-1 max-w-[62ch] text-ink-2">{about}</p>
      {body}
    </li>
  );

  return (
    <div className="wrap grid items-start gap-10 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <ol className="sheet rows">
        {part(1, 'Get an invoice to sell', <>It is made up and signed with a <Mock>TEST key</Mock> in place of the tax authority&rsquo;s. The contract checks the signature all the same. This takes about half a minute; each later step takes some seconds.</>, ready < 4, (
          <>
            {ready > 0 && (
              <ul className="mt-4 grid gap-1.5 text-[0.95rem]" aria-live="polite">
                {TASKS.slice(0, ready + 1).map((t, i) => (
                  <li key={t} className="flex items-baseline gap-2.5">
                    {i < ready ? <Verdict ok>Done</Verdict> : task.busy ? <Spinner /> : null}
                    <span className={i < ready ? '' : 'text-ink-2'}>{t}</span>
                  </li>
                ))}
              </ul>
            )}
            {ready < 4 && <div className="mt-5"><TaskButton task={task} name="prepare" busyText="Making it ready…" onRun={prepare}>Get an invoice</TaskButton></div>}
            {ready < 4 && task.error && <div className="mt-4"><Notice tone="bad">{task.error} You can press the button again.</Notice></div>}
          </>
        ))}
        {part(2, 'Round one: each app keeps its own list', 'Both apps make sure that a government signed the invoice, and that it is not on their own list. That is all an app on its own can do. Each pays the largest advance that the register allows, at a MOCK rate for the rupee.', next?.startsWith('alone') ?? false, ready === 4 && (
          <>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">{app('alone-0')}{app('alone-1')}</div>
            {twice !== undefined && (
              <div className="mt-5"><Notice tone="bad">
                <strong>You were paid twice: {amount(twice)} USDC for one invoice.</strong> <span className="text-ink">Its buyer will pay once. One of these apps has lost its money, and neither did anything wrong.</span>
              </Notice></div>
            )}
          </>
        ))}
        {part(3, 'Round two: the same code asks the register', 'You have a second invoice of the same amount. Before either app pays, it takes the invoice in the register, in the same transaction.', next?.startsWith('shared') ?? false, twice !== undefined && (
          <>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">{app('shared-0')}{app('shared-1')}</div>
            {sales['shared-1']?.refusal && (
              <div className="mt-5"><Notice tone="good"><strong className="text-ink">You were paid once.</strong> <span className="text-ink">App B has all its money, and it did not have to know App A.</span></Notice></div>
            )}
            {sales['shared-1']?.paid !== undefined && <div className="mt-5"><Notice tone="bad">App B paid. That must never happen: please tell us through the source code page.</Notice></div>}
          </>
        ))}
        {part(4, 'The buyer pays', <>App A&rsquo;s price is {terms.fee_percent_for_30_days}% of the advance for 30 days. When the buyer pays, the contract gives the app its advance and its fee, and you the rest.</>, !next && ready === 4 && !share, sales['shared-1'] && (
          <>
            {!share && <div className="mt-5"><TaskButton task={task} name="pay" busyText="Paying…" onRun={pay}>Pay it as the buyer</TaskButton></div>}
            {!share && task.error && <div className="mt-4"><Notice tone="bad">{task.error} You can press the button again.</Notice></div>}
            {share && (
              <>
                <dl className="mt-5 grid max-w-[30rem] grid-cols-[1fr_auto] gap-x-6 gap-y-1.5" aria-live="polite">
                  <dt>The buyer paid</dt><dd className="figure text-right font-semibold">{amount(share.owed)} USDC</dd>
                  <dt className="text-ink-2">App A&rsquo;s advance, back</dt><dd className="figure text-right">{amount(share.owed - share.rest - share.fee)} USDC</dd>
                  <dt className="text-ink-2">App A&rsquo;s fee for one day</dt><dd className="figure text-right">{amount(share.fee, 7, 4)} USDC</dd>
                  <dt className="text-ink-2">The rest, to you</dt><dd className="figure text-right">{amount(share.rest)} USDC</dd>
                </dl>
                <p className="mt-3 text-[0.95rem]">One transaction: <Id value={share.hash} kind="tx" />.</p>
                <div className="mt-6 flex flex-wrap gap-3">
                  <Link className="btn" href={`/explorer?key=${toHex(papers[1]!.invoice.key)}`}>See its record</Link>
                  <Link className="btn btn-line" href="/build">Add the check to your contract</Link>
                  <button type="button" className="btn btn-line" onClick={again}>Start again</button>
                </div>
              </>
            )}
          </>
        ))}
      </ol>

      <aside aria-labelledby="purse" className="sheet lg:sticky lg:top-32">
        <div className="flex items-start justify-between gap-4 px-5 pt-5">
          <div>
            <h2 id="purse" className="tag text-[0.72rem]! leading-normal!">Your invoice</h2>
            <p className="figure mt-3 text-[2rem] leading-none font-semibold [font-stretch:110%]">{face ? money(face.face, 'INR') : <span className="text-ink-2">Nothing yet</span>}</p>
            {face && <p className="mt-2 text-[0.9rem] text-ink-2">Number {papers[twice === undefined ? 0 : 1]!.invoice.documentNumber}</p>}
          </div>
          {face ? <Seal id={toHex(papers[twice === undefined ? 0 : 1]!.invoice.key)} size={92} /> : <div className="size-[92px] rounded-full border border-dashed border-ink/40" aria-hidden="true" />}
        </div>
        <div className="perf-x mt-5" aria-hidden="true" />
        <div className="px-5 pt-4 pb-5">
          <h2 className="tag text-[0.72rem]! leading-normal!">What you were paid</h2>
          <ul className="mt-3 grid gap-1.5" aria-live="polite">
            {SPOTS.map((spot, i) => sales[spot]?.paid !== undefined && (
              <li key={spot} className={`flex justify-between gap-4 ${i === 1 ? 'text-red' : ''}`}><span>Round {i < 2 ? 'one' : 'two'}, {NAMES[i % 2]}</span><span className="figure">{amount(sales[spot].paid)}</span></li>
            ))}
            {share && <li className="flex justify-between gap-4"><span>The rest, when the buyer paid</span><span className="figure">{amount(share.rest)}</span></li>}
          </ul>
          <p className="mt-3 flex justify-between gap-4 border-t border-rule pt-3 font-semibold"><span>In all</span><span className="figure">{amount(got)} USDC</span></p>
          <p className="mt-3 text-[0.9rem] text-ink-2">Test USDC. The network fees are paid for you.</p>
          {lost && lost.deals > 0 && (
            <p className="mt-3 border-t border-rule pt-3 text-[0.9rem] text-ink-2">
              So far App B of round one has paid <span className="figure">{amount(lost.advanced)}</span> test USDC for <span className="figure">{lost.deals}</span> {lost.deals === 1 ? 'invoice that App A had' : 'invoices that App A had'} already bought. Our own tests are in that count.
            </p>
          )}
        </div>
      </aside>
    </div>
  );
}
