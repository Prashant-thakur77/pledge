'use client';
// One seller, one invoice, two lending apps. The visitor sells it to both: first
// to apps that keep only their own list, then to the same code with the register.
import { toHex } from '@pledge/sdk';
import Link from 'next/link';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFollow, useTop } from '@/components/steps';
import { Failed, Id, Mock, Notice, RecordLink, Spinner, TaskButton, Verdict, useTask } from '@/components/ui';
import { amount, thousandths } from '@/lib/format';
import { pause } from '@/lib/recover';
import { type Session, useSession } from '@/lib/session';
import { AppBox } from './app-box';
import { Purse } from './purse';
import { NAMES, type Paper, SPOTS, type Sale, type Share, type Spot, Table, usdc } from './table';

const TASKS = [
  'The invoice is signed with a TEST key',
  'A throwaway account is open for you',
  'The seller’s made-up tax number is linked to it',
  'The register checked the signature and wrote the invoice down',
];

export function Rounds(props: { recordedRefusal?: string; terms: { fee_percent_for_30_days: number } }) {
  const { session, error } = useSession();
  if (error)
    return (
      <div className="wrap">
        <Notice tone="bad">{error} The recorded run is below.</Notice>
      </div>
    );
  if (session && !session.config.lenders)
    return (
      <div className="wrap">
        <Notice>The two lending apps are not on this network. The recorded run is below.</Notice>
      </div>
    );
  return <Game session={session} {...props} />;
}

/** The page shows its steps before the network answers. Only the first button waits for the session. */
function Game({
  session,
  recordedRefusal,
  terms,
}: {
  session?: Session;
  recordedRefusal?: string;
  terms: { fee_percent_for_30_days: number };
}) {
  const current = useRef(session);
  useEffect(() => {
    current.current = session;
  }, [session]);
  const lenders = session?.config.lenders;
  const table = useMemo(() => lenders && new Table(() => current.current!, lenders), [lenders]);
  const task = useTask();
  const [list, toTop] = useTop();
  const [papers, setPapers] = useState<Paper[]>([]);
  /** How many of the four things that make an invoice ready are done. */
  const [ready, setReady] = useState(0);
  const [sales, setSales] = useState<Partial<Record<Spot, Sale>>>({});
  const [share, setShare] = useState<Share>();
  const [tills, setTills] = useState<Partial<Record<Spot, bigint>>>({});
  const [lost, setLost] = useState<{ deals: number; advanced: bigint }>();

  const look = useCallback(async () => {
    if (!table) return;
    const found = await table.tills();
    setTills((t) => ({ ...t, ...found }));
    await table.lost().then(setLost, () => setLost((l) => l ?? { deals: 0, advanced: 0n }));
  }, [table]);
  useEffect(() => {
    void look();
  }, [look]);
  /** The server that is asked may be a ledger behind, so it is asked twice. */
  const lookAgain = () => [1_500, 7_000].forEach((wait) => void pause(wait).then(look));

  const prepare = (at: Table) => () =>
    at.prepare((done, made) => {
      setPapers(made);
      setReady(done);
    });

  const sell = (at: Table, spot: Spot) => async () => {
    const { proof, ...sale } = await at.sell(spot);
    setSales((all) => ({ ...all, [spot]: sale }));
    // The app's money changes together with the answer. A moment later the ledger's own figure replaces it.
    const { paid, refusal } = sale;
    if (paid !== undefined) setTills((all) => (all[spot] === undefined ? all : { ...all, [spot]: all[spot] - paid }));
    if (refusal)
      void proof?.then((p) =>
        setSales((all) =>
          all[spot]?.refusal === refusal ? { ...all, [spot]: { refusal: { ...refusal, ...p } } } : all,
        ),
      );
    lookAgain();
  };

  const pay = (at: Table) => async () => {
    setShare(await at.pay(sales['shared-0']!.paid!));
    lookAgain();
  };

  const again = () => {
    table?.clear();
    setPapers([]);
    setReady(0);
    setSales({});
    setShare(undefined);
    task.clear();
    toTop();
  };

  const next = ready < 4 ? undefined : SPOTS.find((spot) => !sales[spot]);
  useFollow(list, ready < 4 ? 'invoice' : (next ?? (share ? 'over' : 'pay')));
  const twice =
    sales['alone-0']?.paid !== undefined && sales['alone-1']?.paid !== undefined
      ? thousandths(sales['alone-0'].paid) + thousandths(sales['alone-1'].paid)
      : undefined;

  const app = (spot: Spot): ReactNode =>
    table && (
      <AppBox
        spot={spot}
        contract={table.app(spot)}
        money={tills[spot]}
        sale={sales[spot]}
        taken={sales['shared-0'] !== undefined}
        recordedRefusal={recordedRefusal}
      >
        {spot === next && (
          <>
            <TaskButton task={task} name={spot} busyText="Selling…" onRun={sell(table, spot)}>
              {spot.endsWith('1') ? `Sell it to ${NAMES[1]} too` : `Sell it to ${NAMES[0]}`}
            </TaskButton>
            {task.error && (
              <div className="mt-3">
                <Failed task={task} restart={again} />
              </div>
            )}
          </>
        )}
      </AppBox>
    );

  const part = (n: number, title: string, about: ReactNode, open: boolean, body?: ReactNode) => (
    <li aria-current={open ? 'step' : undefined} className="px-5 py-6">
      <h2
        className={`font-sans! text-[1.3rem]! leading-snug! ${open || body ? 'font-semibold!' : 'font-normal! text-ink-2'}`}
      >
        {n}. {title}
      </h2>
      <p className="mt-1 max-w-[62ch] text-ink-2">{about}</p>
      {body}
    </li>
  );

  return (
    <div className="wrap grid items-start gap-10 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div>
        <ol ref={list} className="sheet rows scroll-mt-28">
          {part(
            1,
            'Get an invoice to sell',
            <>
              It is made up and signed with a <Mock>TEST key</Mock> in place of the tax authority&rsquo;s. The contract
              checks the signature all the same. This takes about half a minute; each later step takes some seconds.
            </>,
            ready < 4,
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
              {ready < 4 && (
                <div className="mt-5">
                  {table ? (
                    <TaskButton task={task} name="prepare" busyText="Making it ready…" onRun={prepare(table)}>
                      Get an invoice
                    </TaskButton>
                  ) : (
                    <button type="button" className="btn" disabled>
                      <Spinner />
                      Connecting…
                    </button>
                  )}
                </div>
              )}
              {ready < 4 && task.error && (
                <div className="mt-4">
                  <Failed task={task} restart={again} />
                </div>
              )}
            </>,
          )}
          {part(
            2,
            'Round one: each app keeps its own list',
            'Both apps read from the register that the signature on the invoice is genuine. Then each looks at its own list and pays the largest advance the register allows, at a MOCK rate for the rupee. App A tells nobody that it bought the invoice, so App B cannot know.',
            next?.startsWith('alone') ?? false,
            ready === 4 && (
              <>
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  {app('alone-0')}
                  {app('alone-1')}
                </div>
                {twice !== undefined && (
                  <div className="mt-5">
                    <Notice tone="bad">
                      <strong>You were paid twice: {amount(twice, 7, 3)} USDC for one invoice.</strong>{' '}
                      <span className="text-ink">
                        Its buyer will pay once. One of these apps has lost its money, and neither did anything wrong.
                      </span>
                    </Notice>
                  </div>
                )}
              </>
            ),
          )}
          {part(
            3,
            'Round two: the same code also takes the invoice in the register',
            'You have a second invoice of the same amount. Before either app pays, it now takes the invoice in the register, in the same transaction. Nothing else is different.',
            next?.startsWith('shared') ?? false,
            twice !== undefined && (
              <>
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  {app('shared-0')}
                  {app('shared-1')}
                </div>
                {sales['shared-1']?.refusal && (
                  <div className="mt-5">
                    <Notice tone="good">
                      <strong className="text-ink">You were paid once.</strong>{' '}
                      <span className="text-ink">App B has all its money, and it did not have to know App A.</span>
                    </Notice>
                  </div>
                )}
                {sales['shared-1']?.paid !== undefined && (
                  <div className="mt-5">
                    <Notice tone="bad">
                      App B paid. That must never happen: please tell us through the source code page.
                    </Notice>
                  </div>
                )}
              </>
            ),
          )}
          {part(
            4,
            'The buyer pays',
            <>
              App A&rsquo;s price is {terms.fee_percent_for_30_days}% of the advance for 30 days. When the buyer pays,
              the contract gives the app its advance and its fee, and you the rest.
            </>,
            !next && ready === 4 && !share,
            table && sales['shared-1'] && (
              <>
                {!share && (
                  <div className="mt-5">
                    <TaskButton task={task} name="pay" busyText="Paying…" onRun={pay(table)}>
                      Pay it as the buyer
                    </TaskButton>
                  </div>
                )}
                {!share && task.error && (
                  <div className="mt-4">
                    <Failed task={task} restart={again} />
                  </div>
                )}
                {share && (
                  <>
                    <dl className="mt-5 grid max-w-[30rem] grid-cols-[1fr_auto] gap-x-6 gap-y-1.5" aria-live="polite">
                      <dt>The buyer paid</dt>
                      <dd className="figure text-right font-semibold">{amount(share.owed, 7, 3)} USDC</dd>
                      <dt className="text-ink-2">App A&rsquo;s advance, back</dt>
                      <dd className="figure text-right">{amount(share.owed - share.rest - share.fee, 7, 3)} USDC</dd>
                      <dt className="text-ink-2">App A&rsquo;s fee so far</dt>
                      <dd className="figure text-right">{amount(share.fee, 7, 4)} USDC</dd>
                      <dt className="text-ink-2">The rest, to you</dt>
                      <dd className="figure text-right">{amount(share.rest, 7, 3)} USDC</dd>
                    </dl>
                    <p className="mt-3 text-[0.95rem]">
                      One transaction: <Id value={share.hash} kind="tx" />.
                    </p>
                  </>
                )}
              </>
            ),
          )}
        </ol>
        {share && (
          <section className="sheet mt-8 scroll-mt-28 scroll-mb-6 px-5 pt-5 pb-6" aria-labelledby="after">
            <h2 id="after" tabIndex={-1} className="font-sans! text-[1.3rem]! leading-snug! font-semibold!">
              What the two apps paid you for one invoice
            </h2>
            <div className="mt-5 grid gap-x-8 gap-y-6 sm:grid-cols-2">
              <div className="border-t-4 border-red pt-3">
                <p>Each app with its own list</p>
                <p className="figure mt-2 text-[2.4rem] leading-none font-semibold text-red [font-stretch:110%]">
                  {amount(twice!, 7, 3)} <span className="text-[1.1rem]">USDC</span>
                </p>
                <p className="mt-2 text-[0.95rem] text-ink-2">
                  The buyer pays one of them. The other has lost {usdc(sales['alone-1']!.paid!)} USDC.
                </p>
              </div>
              <div className="border-t-4 border-ok pt-3">
                <p>The same code with the register</p>
                <p className="figure mt-2 text-[2.4rem] leading-none font-semibold [font-stretch:110%]">
                  {usdc(sales['shared-0']!.paid!)} <span className="text-[1.1rem]">USDC</span>
                </p>
                <p className="mt-2 text-[0.95rem] text-ink-2">
                  App A has it back, with its fee. App B was refused and lost nothing.
                </p>
              </div>
            </div>
            <div className="mt-6 flex flex-wrap gap-3">
              <RecordLink id={toHex(papers[1]!.invoice.key)} />
              <Link className="btn btn-line" href="/build">
                Add the check to your contract
              </Link>
              <button type="button" className="btn btn-line" onClick={again}>
                Start again
              </button>
            </div>
          </section>
        )}
      </div>

      <Purse invoice={papers[twice === undefined ? 0 : 1]?.invoice} sales={sales} lost={lost} />
    </div>
  );
}
