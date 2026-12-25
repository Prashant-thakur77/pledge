'use client';
import type { Wallet } from '@pledge/wallet';
import { useCallback, useEffect, useRef, useState } from 'react';
import { InvoiceLine } from '@/components/invoice-line';
import { AddressHint, AmountHint, Notice, TaskButton, Unread, useTask } from '@/components/ui';
import { amount, parseAmount } from '@/lib/format';
import { exact } from '@/lib/cover-math';
import { few } from '@/lib/few';
import { kept } from '@/lib/keep';
import { noteAddress } from '@/lib/note-address';
import { fromContract } from '@/lib/recent';
import { type Row, useApi } from '@/lib/records';
import { pause } from '@/lib/play';
import { type Session, explain, isAddress, onceOnly } from '@/lib/session';
import { address, call, explainNote, i128, read } from '@/lib/market';

interface Held {
  row: Row;
  note: string;
  mine: bigint;
  supply: bigint;
  cash: bigint;
}

/** Where the browser keeps the invoices whose notes an account holds: the list of the newest invoices soon leaves them behind. */
const notedIn = (s: Session, account: string) => `pledge.${s.config.registry.slice(0, 8)}.notes.${account}`;

/** Notes this account holds. A note owns its invoice in the register, so the invoice's owner is the note. */
export function Notes({
  s,
  wallet,
  split,
  done,
}: {
  s: Session;
  wallet: Wallet;
  /** The invoice that this account split last. */ split?: string;
  done: () => void;
}) {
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
    const known = [...new Set([wanted.current, ...(kept.get(name) ?? '').split(',')])].filter(
      (key) => !!key,
    ) as string[];
    const own = await Promise.all(known.map((key) => fromContract(s, key)));
    const rows = [
      ...own.filter((r) => r !== undefined),
      ...(owned.data?.records ?? []).filter((r) => !known.includes(r.key)),
    ];
    const found = await few(
      rows.filter(
        (r) => r.owner?.startsWith('C') && r.owner === noteAddress(s.config.notes!, r.key, s.config.passphrase),
      ),
      async (row) => {
        const note = row.owner!;
        const asked = `${note}.${wallet.address}`;
        if (!known.includes(row.key) && Date.now() - (none.current.get(asked) ?? 0) < 60_000) return undefined;
        const mine = await read<bigint>(s, note, 'balance', [address(wallet.address)]);
        if (mine === 0n) {
          none.current.set(asked, Date.now());
          return undefined;
        }
        const [cash, supply] = await read<[bigint, bigint, unknown]>(s, note, 'backing');
        return { row, note, mine, supply, cash };
      },
    );
    const all = found.filter((h): h is Held => !!h);
    kept.set(name, all.map((h) => h.row.key).join());
    setHeld(all);
    return all;
  }, [s, wallet.address, owned.data]);
  const newest = useRef(load);
  useEffect(() => {
    newest.current = load;
  }, [load]);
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
      if (here) {
        wanted.current = undefined;
        setLooking(false);
      }
    })();
    return () => {
      here = false;
    };
  }, [split]);
  // Not an empty list: "you hold no notes" must not follow from silence.
  const look = useCallback(
    () =>
      load().then(
        () => setError(undefined),
        (e) => setError(explain(e)),
      ),
    [load],
  );
  useEffect(() => {
    if (owned.data) void look();
  }, [owned.data, look]);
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
      <p className="mt-3 max-w-[62ch] text-ink-2">
        Split an invoice you hold into notes, one for each unit still owed, and hand some on. When the buyer pays, each
        holder redeems a share of what came in.
      </p>
      {notice && (
        <div className="mt-5">
          <Notice tone="good">{notice}</Notice>
        </div>
      )}
      <div className="sheet rows mt-6">
        <Unread of={{ data: held, error: owned.error ?? error }} />
        {held === undefined && !owned.error && !error && (
          <p className="px-5 py-6 text-ink-2">Looking for notes you hold…</p>
        )}
        {looking && held && (
          <p className="px-5 py-6 text-ink-2" role="status">
            Looking for your new notes…
          </p>
        )}
        {!looking && held?.length === 0 && (
          <p className="px-5 py-6">
            You hold no notes. Open &ldquo;Sell, split or close this position&rdquo; on an invoice above to make some.
          </p>
        )}
        {held?.map((h) => (
          <InvoiceLine key={h.note} row={h.row}>
            <NoteActions s={s} wallet={wallet} held={h} done={changed} />
          </InvoiceLine>
        ))}
      </div>
    </section>
  );
}

function NoteActions({
  s,
  wallet,
  held,
  done,
}: {
  s: Session;
  wallet: Wallet;
  held: Held;
  done: (message: string, after: Held) => void;
}) {
  const task = useTask();
  const [to, setTo] = useState('');
  const [text, setText] = useState('');
  const shown = (n: bigint) => (n > 0n && n < 100_000n ? exact(n) : amount(n));
  // Someone who types the rounded number that stands above the field means all of them.
  const units = !text.trim() || text.trim() === shown(held.mine) ? held.mine : parseAmount(text, 7);
  const me = address(wallet.address);
  return (
    <div className="grid gap-3">
      <p className="text-[0.95rem]">
        You hold <strong className="figure">{shown(held.mine)}</strong> of{' '}
        <span className="figure">{shown(held.supply)}</span> notes. Paid into the note so far:{' '}
        <strong className="figure">{amount(held.cash)} USDC</strong>.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="field">
          <span>Notes</span>
          <input
            className="input figure w-28!"
            inputMode="decimal"
            value={text}
            placeholder="All"
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <label className="field grow">
          <span>Send to account</span>
          <input className="input mono text-[0.85rem]!" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <TaskButton
          task={task}
          name="send"
          busyText="Sending…"
          className="btn btn-line"
          disabled={!units || !isAddress(to.trim())}
          onRun={async () => {
            await onceOnly(call(s, wallet, held.note, 'transfer', [me, address(to.trim()), i128(units!)], explainNote));
            // An empty number means all of them, so the address goes too.
            setTo('');
            setText('');
            done(`Sent ${shown(units!)} notes.`, { ...held, mine: held.mine - units! });
          }}
        >
          Send notes
        </TaskButton>
        <TaskButton
          task={task}
          name="redeem"
          busyText="Redeeming…"
          className="btn btn-small"
          disabled={!units}
          onRun={async () => {
            const { value } = await call<bigint>(s, wallet, held.note, 'redeem', [me, i128(units!)], explainNote);
            setText('');
            done(`Redeemed. ${shown(value)} USDC came to your account.`, {
              ...held,
              mine: held.mine - units!,
              supply: held.supply - units!,
              cash: held.cash - value,
            });
          }}
        >
          Redeem
        </TaskButton>
        <AmountHint text={text} decimals={7} />
        <AddressHint text={to} />
      </div>
      {task.error && (
        <p role="alert" className="text-red">
          {task.error}
        </p>
      )}
    </div>
  );
}
