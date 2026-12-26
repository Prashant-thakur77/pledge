'use client';
import { Status, accountRef, ackKey, fromHex, toHex } from '@pledge/sdk';
import { CallError, type Submit, type Wallet } from '@pledge/wallet';
import { useEffect, useMemo, useRef, useState } from 'react';
import { WithAccount } from '@/components/account';
import { InvoiceLine } from '@/components/invoice-line';
import { OwnRecord } from '@/components/standing';
import {
  AmountHint,
  Done,
  FieldRow,
  Id,
  Latest,
  Notice,
  Spinner,
  TaskButton,
  TaskError,
  Unread,
  useTask,
} from '@/components/ui';
import { amount, day, money, parseAmount } from '@/lib/format';
import { earlier, onceMore, pause, paymentBy } from '@/lib/play';
import { useNamed, useRecent } from '@/lib/recent';
import { LISTED, type Row, isHeld, useApi } from '@/lib/records';
import { cover } from '@/lib/results';
import { type Session, act, byBank, refusedBy, relay, useSession } from '@/lib/session';
import { type Stay, useStay, useStaying } from '@/lib/stay';

interface Request {
  id: string;
  at: string;
  seller: string;
  claim: { seller: string; invoice_ref: string; face: string; currency: string; due: number };
}

/** What the last step did, and whether it closed the invoice. */
interface Outcome {
  text: string;
  hash?: string;
  key?: string;
  closed?: boolean;
}

export function BuyerDesk() {
  const { session } = useSession();
  return (
    <>
      {session && !session.wallets.buyer && <Asked s={session} />}
      <WithAccount
        desk="buyer"
        wantsMoney
        why="The account signs for your debts and pays them."
        seal="/buyer"
        steps={[
          'Open an account. Fees are paid for you.',
          'Confirm a debt a seller asked you about. Your signature registers the invoice.',
          'Pay an invoice that names you. The contract sends the money to whoever holds it now.',
          'Or pay one of the test invoices to see where the money goes.',
        ]}
      >
        {(s, wallet, account) => <Desk s={s} wallet={wallet} refresh={account.refresh} />}
      </WithAccount>
    </>
  );
}

/** The invoice that a letter or another desk sent its reader to. It is shown before anything is asked of them. */
function Asked({ s }: { s: Session }) {
  const recent = useRecent(s);
  const key = useNamed(recent.refresh);
  const index = useApi<{ record: Row } | { pending: true }>(key ? `/api/records/${key}` : undefined, 15);
  if (!key) return null;
  const listed = index.data && 'record' in index.data ? index.data.record : undefined;
  const row = recent.merge(listed && [listed])?.[0];
  if (!row)
    return index.error ? (
      <div className="wrap mb-12">
        <Notice tone="bad">{index.error}</Notice>
      </div>
    ) : (
      <div className="wrap mb-12 flex items-center gap-2 text-ink-2" role="status">
        <Spinner />
        Reading the invoice you were sent to…
      </div>
    );
  const held = isHeld(row);
  const bank = byBank(s.config, row);
  return (
    <section className="wrap mb-14" aria-labelledby="asked">
      <h2 id="asked">The invoice you were asked about</h2>
      <div className="sheet mt-6">
        <InvoiceLine row={row} />
        <dl className="grid gap-x-8 gap-y-3 border-t border-rule px-5 py-4 sm:grid-cols-2">
          <div>
            <dt className="head">Sold by</dt>
            <dd>
              <Id value={row.seller} kind="address" />
            </dd>
          </div>
          <div>
            <dt className="head">Held by</dt>
            <dd>
              {row.owner ? (
                <Id value={row.owner} kind="address" />
              ) : row.status === Status.Registered ? (
                'Nobody. Pay the seller as usual'
              ) : (
                'Nobody'
              )}
            </dd>
          </div>
        </dl>
      </div>
      <p className="mt-4 max-w-[68ch]">
        {!held
          ? 'There is nothing to pay here.'
          : row.external === null
            ? 'The service has not said yet whether its holder pays by bank. If you are asked to pay by bank, call the seller first, on a number you already have.'
            : bank
              ? 'Its holder pays the seller outside the register, and may ask you to pay by bank too. This page cannot confirm bank details, so call the seller on a number you already have before you pay.'
              : 'Compare the holder with the one in your letter. To pay here, open an account below: the contract sends the money to whoever holds the invoice.'}
      </p>
    </section>
  );
}

function Desk({ s, wallet, refresh }: { s: Session; wallet: Wallet; refresh: () => void }) {
  const ref = useMemo(() => toHex(accountRef(wallet.address)), [wallet.address]);
  const requests = useApi<{ requests: Request[] }>(`/api/ack-requests?buyer=${wallet.address}`, 8);
  const mine = useApi<{ records: Row[] }>(`/api/records?buyer=${wallet.address}&buyer_ref=${ref}&limit=${LISTED}`, 8);
  const open = useApi<{ records: Row[] }>('/api/records?status=1,2&limit=20&visitors=1', 10);
  const recent = useRecent(s);
  const named = useNamed(recent.refresh);
  const [last, setLast] = useState<Outcome>();
  const reload = (o?: Outcome) => {
    setLast(o);
    if (o?.key) void recent.refresh(o.key);
    void mine.reload();
    void open.reload();
    refresh();
  };
  const owed = recent.latest(mine.data?.records);
  const known = new Set(owed?.map((r) => r.key));
  const { rows: test, stay } = useStay(
    s,
    recent
      .merge(open.data?.records)
      ?.filter((r) => isHeld(r) && r.test_key === 1 && !known.has(r.key) && r.key !== s.config.showcase?.taken.key),
  );
  const payable = test?.filter((r) => !(last?.closed && r.key === last.key));
  /** Confirmed in this tab. The service leaves them out as soon as its index has them. */
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const waiting = requests.data?.requests.filter((r) => !confirmed.includes(r.id));
  return (
    <>
      {last && (
        <div className="wrap mt-8">
          <Done
            hash={last.hash}
            next={last.key ? { href: `/explorer?key=${last.key}`, text: 'See the invoice’s record' } : undefined}
          >
            {last.text}
          </Done>
        </div>
      )}
      <section className="wrap mt-12" aria-labelledby="requests">
        <h2 id="requests">Waiting for your confirmation</h2>
        <div className="sheet rows mt-6">
          <Unread of={requests} />
          {waiting?.length === 0 && (
            <p className="px-5 py-6">
              Nobody is asking you to confirm a debt. A seller can send you one using your account{' '}
              <Id value={wallet.address} n={8} />.
            </p>
          )}
          {waiting?.map((r) => (
            <Confirm
              key={r.id}
              s={s}
              wallet={wallet}
              request={r}
              done={(hash) => {
                setConfirmed((before) => [...before, r.id]);
                reload({ text: 'Confirmed. The seller can now offer this invoice to financiers.', hash });
                void requests.reload();
              }}
            />
          ))}
        </div>
      </section>
      <section className="wrap mt-16" aria-labelledby="owed">
        <h2 id="owed">Invoices that name you</h2>
        <div className="sheet rows mt-6">
          <Unread of={mine} />
          {owed?.length === 0 && <p className="px-5 py-6">None yet.</p>}
          {owed?.map((r) => (
            <InvoiceLine key={r.key} row={r}>
              <Settle s={s} wallet={wallet} row={r} named done={reload} />
            </InvoiceLine>
          ))}
          <Latest of={mine} />
        </div>
      </section>
      <OwnRecord address={wallet.address} rules={cover.rules} />
      {payable && payable.length > 0 && (
        <section className="wrap mt-16" aria-labelledby="test">
          <h2 id="test">Test invoices anyone may pay</h2>
          <p className="mt-3 max-w-[62ch] text-ink-2">Their buyers are made up. Pay one to see where the money goes.</p>
          <div className="sheet rows mt-6">
            {payable.map((r) => (
              <InvoiceLine key={r.key} row={r} named={r.key === named}>
                <Settle s={s} wallet={wallet} row={r} stay={stay} done={reload} />
              </InvoiceLine>
            ))}
          </div>
        </section>
      )}
    </>
  );
}

function Confirm({
  s,
  wallet,
  request: { claim, seller },
  done,
}: {
  s: Session;
  wallet: Wallet;
  request: Request;
  done: (hash: string) => void;
}) {
  const task = useTask();
  return (
    <article className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4">
      <h3 className="figure text-xl">{money(claim.face, claim.currency)}</h3>
      <p className="text-ink-2">
        To <Id value={seller} kind="address" />, due {day(claim.due)}
      </p>
      <div className="ml-auto">
        <TaskButton
          task={task}
          name="ack"
          busyText="Confirming…"
          onRun={async () => {
            const invoice_ref = fromHex(claim.invoice_ref);
            const args = {
              buyer: wallet.address,
              claim: {
                seller: claim.seller,
                invoice_ref,
                face: BigInt(claim.face),
                currency: claim.currency,
                due: BigInt(claim.due),
              },
            };
            /** Refused as registered already: an earlier try went through without an answer, or the seller has used the reference twice. */
            const confirmed = async () => {
              const key = ackKey(wallet.address, invoice_ref);
              const { result: is } = await s.registry.record({ key });
              const { seller, face, due } = args.claim;
              if (is && (is.seller !== seller || is.face !== face || is.due !== due))
                throw new Error(
                  'You have confirmed another debt with the same reference. This one is not confirmed: ask the seller to send it again.',
                );
              return earlier<Uint8Array>(s, key, 'registered');
            };
            const { hash } = await onceMore(1, confirmed, () => act<Uint8Array>(s, wallet, 'ack', args));
            done(hash);
          }}
        >
          I owe this
        </TaskButton>
      </div>
      <TaskError task={task} className="basis-full" />
    </article>
  );
}

const ignore: Stay = () => undefined;
const written = (units: bigint) => amount(units, 7, 7).replace(/,/g, '');

function Settle({
  s,
  wallet,
  row,
  stay = ignore,
  named,
  done,
}: {
  s: Session;
  wallet: Wallet;
  row: Row;
  /** For a list that drops what is paid. */ stay?: Stay;
  named?: boolean;
  done: (outcome: Outcome) => void;
}) {
  const task = useTask();
  const left = BigInt(row.owed) - BigInt(row.paid);
  const coin = row.token === s.config.tokens.EURC ? 'EURC' : 'USDC';
  const [text, setText] = useState('');
  const latest = useRef(left);
  useEffect(() => {
    const before = latest.current;
    latest.current = left;
    // An amount that somebody is typing stays. Nothing is left after a payment whose answer was lost, and its payer still has to ask what became of it.
    if (left > 0n) setText((now) => (!now || now === written(before) ? written(left) : now));
  }, [left]);
  /** The amount just paid must not stand there for a second press. Until the line shows less than was left `before`, the box is empty. */
  const clear = (before: bigint) => setText(latest.current === before ? '' : written(latest.current));
  useStaying(stay, row.key, !!(task.busy || task.error));
  // After an error the button stays: the next press finds out whether the last payment went through.
  const open = isHeld(row) || (row.status === Status.Paid && !!(task.busy || task.error));
  const units = parseAmount(text, 7);
  /** The last payment, if no answer came: when it was sent, what had been paid before it, and what was signed. */
  const unsure = useRef<{ at: number; paid: bigint; units?: bigint; signed: Parameters<Submit>[0] }>(undefined);
  const record = async () => (await s.registry.record({ key: fromHex(row.key) })).result!;

  /**
   * What became of that payment. The contract would take a part payment a second time, so nothing new is signed before
   * this is known. For the same amount the old approval is sent again: the ledger takes an approval only once. For
   * another amount the old payment has to be too old to go through, which takes two minutes.
   */
  const followUp = async (): Promise<Outcome | undefined> => {
    const last = unsure.current;
    if (!last) return undefined;
    const arrived = async (tries: number) => {
      for (let i = 0; i < tries; i++) {
        if (i) await pause(2_000);
        const now = await record();
        if (now.paid > last.paid) {
          const own = await paymentBy(row.key, wallet.address, last.paid, now.paid);
          return own && { ...own, closed: now.paid >= now.owed };
        }
      }
      return undefined;
    };
    const same = last.units === units;
    const wait = () =>
      new Error('Your last payment may still go through. Nothing new was sent. Press again in a minute.');
    let own = await arrived(same ? 1 : 3);
    let sent = false;
    if (!own && same) {
      const answer = await relay(last.signed);
      const through = answer.success || answer.earlier;
      if (through) own = await arrived(8);
      sent = answer.success;
      // Only a refusal ends it. Anything else may have reached the ledger all the same.
      if (!own && (through || (!answer.refused && answer.code === undefined))) throw wait();
    } else if (!own && Date.now() < last.at + 130_000) throw wait();
    unsure.current = undefined;
    if (!own) return undefined;
    const paid = `${amount(own.value)} ${coin} to the owner of the invoice.`;
    return {
      text: sent ? `Paid ${paid}` : `Your last payment had gone through: ${paid} Nothing more was sent now.`,
      hash: own.hash,
      key: row.key,
      closed: own.closed,
    };
  };
  const pay = async () => {
    const last = unsure.current;
    const found = await followUp();
    if (last && found) {
      clear(BigInt(row.owed) - last.paid);
      return done(found);
    }
    const { paid } = await record();
    let signed: Parameters<Submit>[0] | undefined;
    try {
      const { value, hash } = await act<bigint>(
        s,
        wallet,
        'pay',
        { payer: wallet.address, key: fromHex(row.key), amount: units, token: row.token },
        async (body) => {
          signed = body;
          const answer = await relay(body);
          if (answer.unsent) signed = undefined;
          return answer;
        },
      );
      clear(left);
      done({
        text: `Paid ${amount(value)} ${coin} to the owner of the invoice.`,
        hash,
        key: row.key,
        closed: value === left,
      });
    } catch (e) {
      if (signed && !refusedBy(e)) unsure.current = { at: Date.now(), paid, units, signed };
      // Said of the invoice's owner. The payer here has just been made able to hold it.
      if (e instanceof CallError && /cannot hold the token/.test(e.message))
        throw new CallError(
          `The invoice’s holder has an account that cannot receive ${coin} at the moment. Nothing was sent.`,
          undefined,
          true,
        );
      throw e;
    }
  };
  return (
    <div className="grid gap-3">
      {row.owner && (
        <p className="text-[0.95rem]">
          Owned by <Id value={row.owner} kind="address" />.{open && ' Your payment goes there.'}
        </p>
      )}
      {row.status === Status.Registered && (
        <p className="text-[0.95rem]">Not financed yet, so there is nothing to pay here.</p>
      )}
      <FieldRow>
        {open && (
          <>
            <label className="field">
              <span>Payment in {coin}</span>
              <input
                className="input figure w-44!"
                inputMode="decimal"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
            <TaskButton task={task} name="pay" busyText="Paying…" disabled={!units} onRun={pay}>
              Pay the owner
            </TaskButton>
            <AmountHint text={text} decimals={7} />
          </>
        )}
        {named && (open || row.status === Status.Registered) && (
          <TaskButton
            task={task}
            name="dispute"
            busyText="Sending…"
            className="btn btn-line"
            onRun={async () => {
              if (
                !confirm(
                  'Dispute this invoice? Nobody can finance or pay it until the arbiter decides. After 30 days without a decision, anyone can lift the dispute. You cannot take it back.',
                )
              )
                return;
              const key = fromHex(row.key);
              // Refused as disputed already, if an earlier try went through without an answer.
              const { hash } = await onceMore(
                16,
                () => earlier<unknown>(s, key, 'contested'),
                () => act<unknown>(s, wallet, 'dispute', { buyer: wallet.address, key, reason: 'goods' }),
              );
              done({
                text: 'Disputed. Nobody can finance or collect this invoice until the arbiter decides. After 30 days without a decision, anyone can lift the dispute.',
                hash,
                key: row.key,
              });
            }}
          >
            Dispute
          </TaskButton>
        )}
      </FieldRow>
      <TaskError task={task} />
    </div>
  );
}
