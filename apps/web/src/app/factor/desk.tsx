'use client';
import { Level, Status } from '@pledge/sdk';
import type { Wallet } from '@pledge/wallet';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { WithAccount } from '@/components/account';
import { InvoiceLine } from '@/components/invoice-line';
import { Done, Mock, Notice, TaskButton, Unread, useTask } from '@/components/ui';
import { DISPUTED, LEVELS, STATUSES, short } from '@/lib/format';
import { useOpenOffers } from '@/lib/offers';
import { useNamed, useRecent } from '@/lib/recent';
import { type Row, useApi } from '@/lib/records';
import { useStay } from '@/lib/stay';
import { type Session, useSession } from '@/lib/session';
import { TryCover, Underwrite } from './cover';
import { Notes } from './notes';
import { FIRST, Preview, useOffers, useOlder } from './offers';
import { Position } from './position';
import { Again, Take, isHeld } from './take';

export function FactorDesk() {
  const { session } = useSession();
  return (
    <>
      <WithAccount
        desk="factor"
        wantsMoney
        why="The account pays the advance and receives the buyer’s payment."
        seal="/factor"
        steps={[
          'Open an account and get test USDC.',
          'Pick an invoice on offer, at the level of proof you need.',
          'Take it. The lock and the advance are one transaction.',
          'If anyone else already holds it, the contract refuses and your money does not move.',
        ]}
      >
        {(s, wallet, account) => <Desk s={s} wallet={wallet} usdc={account.usdc} refresh={account.refresh} />}
      </WithAccount>
      {session && !session.wallets.factor && <Preview s={session} />}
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
  useEffect(() => {
    if (itsLevel !== undefined) setLevel((l) => Math.min(l, itsLevel));
  }, [itsLevel]);
  const { rows: lines, stay } = useStay(
    s,
    known?.filter((r) => r.status === Status.Registered && r.offered > 0 && r.level >= level),
  );
  const listed = lines?.filter((r) => r.key !== won?.row.key);
  const open = useOpenOffers(s, listed, all ? 50 : FIRST, wallet.address);
  useOlder(queue, open, FIRST);
  const { rows: offers, named: forMe, more, closed } = open;
  const others = taken.data?.records.filter((r) => r.owner !== wallet.address);
  // Whoever was sent here for an invoice that is no longer on offer should not have to look for it in vain.
  const sent = known?.find(
    (r) =>
      r.key === named &&
      r.owner !== wallet.address &&
      r.key !== won?.row.key &&
      (r.status !== Status.Registered || !r.offered),
  );
  const reload = () => {
    void queue.reload();
    void taken.reload();
    void mine.reload();
    refresh();
  };
  const held = mine.data?.records.filter((r) => r.key !== gone || !isHeld(r));
  const moved = mine.data && !mine.data.records.some((r) => r.key === gone && isHeld(r));
  useEffect(() => {
    if (moved) setGone(undefined);
  }, [moved]);

  return (
    <>
      <section className="wrap mt-12" aria-labelledby="queue">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 id="queue">On offer</h2>
          <label className="flex items-center gap-3">
            <span className="label">Lowest level you accept</span>
            <select className="input w-auto!" value={level} onChange={(e) => setLevel(Number(e.target.value))}>
              {[3, 2, 1, 0].map((l) => (
                <option key={l} value={l}>
                  L{l} {LEVELS[l]!.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {won && (
          <div className="mt-5 grid gap-3">
            <Done hash={won.hash} next={{ href: `/buyer?key=${won.row.key}`, text: 'Next: pay it as the buyer' }}>
              {won.text}
            </Done>
            <div className="sheet px-5 py-4">
              <p className="mb-3">Now try to finance the same invoice once more. Whoever asks, the contract refuses.</p>
              <Again s={s} wallet={wallet} row={won.row} text="Try to finance it again" />
            </div>
          </div>
        )}
        {sent && (
          <div className="mt-5">
            <Notice>
              The invoice you were sent to,{' '}
              <Link className="link mono" href={`/explorer?key=${sent.key}`}>
                {short(sent.key, 8)}
              </Link>
              , is not on offer now. Its state: {STATUSES[sent.status]}.
            </Notice>
          </div>
        )}
        <div className="sheet rows mt-6">
          <Unread of={queue.list} />
          {offers?.length === 0 && (
            <div className="px-5 py-6">
              <p>Nothing on offer at this level.</p>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <TaskButton
                  task={task}
                  name="offer"
                  busyText="The demo seller is registering one…"
                  onRun={async () => {
                    const r = await fetch('/api/demo/offer', { method: 'POST', body: '{}' });
                    const a = (await r.json()) as { success: boolean; error?: string };
                    if (!a.success) throw new Error(a.error);
                    await new Promise((done) => setTimeout(done, 6000));
                    await queue.reload();
                  }}
                >
                  Ask the demo seller for one
                </TaskButton>
                <Mock />
              </div>
              {task.error && (
                <p role="alert" className="mt-3 text-red">
                  {task.error}
                </p>
              )}
            </div>
          )}
          {queue.offers && !offers && (
            <p className="px-5 py-6 text-ink-2" role="status">
              Asking the contract who each offer is for…
            </p>
          )}
          {offers?.map((r) => (
            <InvoiceLine key={r.key} row={r} named={r.key === named}>
              <Take
                s={s}
                wallet={wallet}
                row={r}
                stay={stay}
                usdc={usdc}
                minLevel={level}
                named={forMe.has(r.key)}
                reload={queue.reload}
                done={(text, hash, advance) => {
                  setWon({ row: { ...r, advance, token: s.config.tokens.USDC }, text, hash });
                  reload();
                }}
              />
            </InvoiceLine>
          ))}
        </div>
        {!all && more > 0 && (
          <button type="button" className="btn btn-line mt-5" onClick={() => setAll(true)}>
            Show {more} more
          </button>
        )}
        {closed > 0 && (
          <p className="mt-4 text-[0.95rem] text-ink-2">
            Not listed: {closed === 1 ? 'one offer that is' : `${closed} offers that are`} for another financier only,
            or too old.
          </p>
        )}
      </section>

      <section className="wrap mt-16" aria-labelledby="held">
        <h2 id="held">Yours</h2>
        {s.config.cover && <TryCover s={s} taken={won?.row.key} reload={() => void queue.reload()} />}
        {handed && (
          <div className="mt-5">
            <Done hash={handed.hash}>{handed.text}</Done>
          </div>
        )}
        {covered && (
          <div className="mt-5">
            <Notice tone="good">{covered}</Notice>
          </div>
        )}
        <div className="sheet rows mt-6">
          <Unread of={mine} />
          {held?.length === 0 && (
            <p className="px-5 py-6">You hold no invoice at the moment. Take one from the list above.</p>
          )}
          {held?.map((r) => (
            <InvoiceLine key={r.key} row={r}>
              {isHeld(r) && (
                <>
                  <p>
                    <Link className="link inline-flex min-h-11 items-center" href={`/notice?key=${r.key}`}>
                      Write to the buyer: who to pay now
                    </Link>
                  </p>
                  <Position
                    s={s}
                    wallet={wallet}
                    row={r}
                    covered={(m, claimed) => {
                      setCovered(m);
                      setHanded(undefined);
                      if (claimed) setGone(r.key);
                      reload();
                    }}
                    handed={(text, hash, notes) => {
                      setHanded({ text, hash });
                      setCovered(undefined);
                      setGone(r.key);
                      if (notes) setSplit(r.key);
                      reload();
                    }}
                  />
                </>
              )}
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
          <p className="mt-3 max-w-[62ch] text-ink-2">
            Try to finance one of these. The contract refuses before your money moves, and the attempt appears in the
            explorer.
          </p>
          <div className="sheet rows mt-6">
            {others.map((r) => (
              <InvoiceLine key={r.key} row={r}>
                <Again s={s} wallet={wallet} row={r} />
              </InvoiceLine>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
