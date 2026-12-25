'use client';
import { Status, accountRef, fromHex, toHex } from '@pledge/sdk';
import { CallError, type Wallet } from '@pledge/wallet';
import { useMemo, useRef, useState } from 'react';
import { WithAccount } from '@/components/account';
import { InvoiceLine } from '@/components/invoice-line';
import { OwnRecord } from '@/components/standing';
import { AmountHint, Done, FieldRow, Id, Notice, Spinner, TaskButton, Unread, useTask } from '@/components/ui';
import { amount, day, money, parseAmount } from '@/lib/format';
import { earlier, pause } from '@/lib/play';
import { useNamed, useRecent } from '@/lib/recent';
import { type Row, useApi } from '@/lib/records';
import { cover } from '@/lib/results';
import { type Session, act, byBank, refusedBy, useSession } from '@/lib/session';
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
  const held = row.status === Status.Pledged || row.status === Status.PartiallyPaid;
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
              <Id value={row.seller} kind={row.seller.startsWith('C') ? 'contract' : 'account'} />
            </dd>
          </div>
          <div>
            <dt className="head">Held by</dt>
            <dd>
              {row.owner ? (
                <Id value={row.owner} kind={row.owner.startsWith('C') ? 'contract' : 'account'} />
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
  const mine = useApi<{ records: Row[] }>(`/api/records?buyer=${wallet.address}&buyer_ref=${ref}&limit=50`, 8);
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
  const known = new Set(mine.data?.records.map((r) => r.key));
  const { rows: test, stay } = useStay(
    s,
    recent
      .merge(open.data?.records)
      ?.filter(
        (r) =>
          (r.status === Status.Pledged || r.status === Status.PartiallyPaid) &&
          r.test_key === 1 &&
          !known.has(r.key) &&
          r.key !== s.config.showcase?.taken.key,
      ),
  );
  const payable = test?.filter((r) => !(last?.closed && r.key === last.key));
  const confirmed = new Set(mine.data?.records.map((r) => `${r.seller}${r.face}${r.due}`));
  const waiting = requests.data?.requests.filter(
    (r) => !confirmed.has(`${r.claim.seller}${r.claim.face}${r.claim.due}`),
  );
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
          {mine.data?.records.length === 0 && <p className="px-5 py-6">None yet.</p>}
          {mine.data?.records.map((r) => (
            <InvoiceLine key={r.key} row={r}>
              <Settle s={s} wallet={wallet} row={r} named done={reload} />
            </InvoiceLine>
          ))}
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
        To <Id value={seller} kind={seller.startsWith('C') ? 'contract' : 'account'} />, due {day(claim.due)}
      </p>
      <div className="ml-auto">
        <TaskButton
          task={task}
          name="ack"
          busyText="Confirming…"
          onRun={async () => {
            const { hash } = await act(s, wallet, 'ack', {
              buyer: wallet.address,
              claim: {
                seller: claim.seller,
                invoice_ref: fromHex(claim.invoice_ref),
                face: BigInt(claim.face),
                currency: claim.currency,
                due: BigInt(claim.due),
              },
            });
            done(hash);
          }}
        >
          I owe this
        </TaskButton>
      </div>
      {task.error && (
        <p role="alert" className="basis-full text-red">
          {task.error}
        </p>
      )}
    </article>
  );
}

const ignore: Stay = () => undefined;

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
  const [text, setText] = useState(() => amount(left, 7, 7).replace(/,/g, ''));
  useStaying(stay, row.key, !!(task.busy || task.error));
  // After an error the button stays: the next press finds out whether the last payment went through.
  const open =
    row.status === Status.Pledged ||
    row.status === Status.PartiallyPaid ||
    (row.status === Status.Paid && !!(task.busy || task.error));
  const units = parseAmount(text, 7);
  /** What was paid before a try that got no answer. The contract would take a part payment a second time. */
  const before = useRef<bigint>(undefined);
  const pay = async () => {
    const key = fromHex(row.key);
    const record = async () => (await s.registry.record({ key })).result!;
    for (let i = 0; before.current !== undefined && i < 3; i++) {
      if (i) await pause(2_000);
      const now = await record();
      const more = now.paid - before.current;
      if (more <= 0n) continue;
      before.current = undefined;
      done({
        text: `Your last payment had gone through: ${amount(more)} USDC to the owner of the invoice. Nothing more was sent now.`,
        hash: (await earlier(s, key, 'paid'))?.hash,
        key: row.key,
        closed: now.paid >= now.owed,
      });
      return;
    }
    const now = (await record()).paid;
    try {
      const { value, hash } = await act<bigint>(s, wallet, 'pay', {
        payer: wallet.address,
        key,
        amount: units,
        token: row.token,
      });
      before.current = undefined;
      done({
        text: `Paid ${amount(value)} USDC to the owner of the invoice.`,
        hash,
        key: row.key,
        closed: value === left,
      });
    } catch (e) {
      before.current = refusedBy(e) ? undefined : now;
      // Said of the invoice's owner. The payer here has just been made able to hold it.
      if (e instanceof CallError && /cannot hold the token/.test(e.message))
        throw new CallError(
          'The invoice’s holder has an account that cannot receive USDC at the moment. Nothing was sent.',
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
          Owned by <Id value={row.owner} kind={row.owner.startsWith('C') ? 'contract' : 'account'} />.
          {open && ' Your payment goes there.'}
        </p>
      )}
      {row.status === Status.Registered && (
        <p className="text-[0.95rem]">Not financed yet, so there is nothing to pay here.</p>
      )}
      <FieldRow>
        {open && (
          <>
            <label className="field">
              <span>Payment in USDC</span>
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
                  'Dispute this invoice? Financing and payment stop until the arbiter decides, and you cannot take it back.',
                )
              )
                return;
              const { hash } = await act(s, wallet, 'dispute', {
                buyer: wallet.address,
                key: fromHex(row.key),
                reason: 'goods',
              });
              done({
                text: 'Disputed. Nobody can finance or collect this invoice until the arbiter decides.',
                hash,
                key: row.key,
              });
            }}
          >
            Dispute
          </TaskButton>
        )}
      </FieldRow>
      {task.error && (
        <p role="alert" className="text-red">
          {task.error}
        </p>
      )}
    </div>
  );
}
