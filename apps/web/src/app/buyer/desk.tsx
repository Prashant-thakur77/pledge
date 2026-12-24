'use client';
import { Status, accountRef, fromHex, toHex } from '@pledge/sdk';
import type { Wallet } from '@pledge/wallet';
import { useMemo, useState } from 'react';
import { WithAccount } from '@/components/account';
import { InvoiceLine } from '@/components/invoice-line';
import { OwnRecord } from '@/components/standing';
import { Done, Id, TaskButton, Unread, useTask } from '@/components/ui';
import { amount, day, money, parseAmount } from '@/lib/format';
import { useNamed, useRecent } from '@/lib/recent';
import { type Row, useApi } from '@/lib/records';
import { cover } from '@/lib/results';
import { type Session, act } from '@/lib/session';

interface Request { id: string; at: string; seller: string; claim: { seller: string; invoice_ref: string; face: string; currency: string; due: number } }

/** What the last step did, and whether it closed the invoice. */
interface Outcome { text: string; hash: string; key?: string; closed?: boolean }

export function BuyerDesk() {
  return (
    <WithAccount desk="buyer" wantsMoney why="The account signs for your debts and pays them." seal="/buyer" steps={["Open an account. Fees are paid for you.", "Confirm a debt a seller asked you about. Your signature registers the invoice.", "Pay an invoice that names you. The contract sends the money to whoever holds it now.", "Or pay one of the test invoices to see where the money goes."]}>
      {(s, wallet, account) => <Desk s={s} wallet={wallet} refresh={account.refresh} />}
    </WithAccount>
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
  const reload = (o?: Outcome) => { setLast(o); if (o?.key) void recent.refresh(o.key); void mine.reload(); void open.reload(); refresh(); };
  const known = new Set(mine.data?.records.map((r) => r.key));
  const payable = recent.merge(open.data?.records)?.filter((r) => (r.status === Status.Pledged || r.status === Status.PartiallyPaid) && !(last?.closed && r.key === last.key) && r.test_key === 1 && !known.has(r.key) && r.key !== s.config.showcase?.taken.key);
  const confirmed = new Set(mine.data?.records.map((r) => `${r.seller}${r.face}${r.due}`));
  const waiting = requests.data?.requests.filter((r) => !confirmed.has(`${r.claim.seller}${r.claim.face}${r.claim.due}`));
  return (
    <>
      {last && <div className="wrap mt-8"><Done hash={last.hash} next={last.key ? { href: `/explorer?key=${last.key}`, text: 'See the invoice’s record' } : undefined}>{last.text}</Done></div>}
      <section className="wrap mt-12" aria-labelledby="requests">
        <h2 id="requests">Waiting for your confirmation</h2>
        <div className="sheet rows mt-6">
          <Unread of={requests} />
          {waiting?.length === 0 && <p className="px-5 py-6">Nobody is asking you to confirm a debt. A seller can send you one using your account <Id value={wallet.address} n={8} />.</p>}
          {waiting?.map((r) => <Confirm key={r.id} s={s} wallet={wallet} request={r} done={(hash) => { reload({ text: 'Confirmed. The seller can now offer this invoice to financiers.', hash }); void requests.reload(); }} />)}
        </div>
      </section>
      <section className="wrap mt-16" aria-labelledby="owed">
        <h2 id="owed">Invoices that name you</h2>
        <div className="sheet rows mt-6">
          <Unread of={mine} />
          {mine.data?.records.length === 0 && <p className="px-5 py-6">None yet.</p>}
          {mine.data?.records.map((r) => <InvoiceLine key={r.key} row={r}><Settle s={s} wallet={wallet} row={r} named done={reload} /></InvoiceLine>)}
        </div>
      </section>
      <OwnRecord address={wallet.address} rules={cover.rules} />
      {payable && payable.length > 0 && (
        <section className="wrap mt-16" aria-labelledby="test">
          <h2 id="test">Test invoices anyone may pay</h2>
          <p className="mt-3 max-w-[62ch] text-ink-2">Their buyers are made up. Pay one to see where the money goes.</p>
          <div className="sheet rows mt-6">{payable.map((r) => <InvoiceLine key={r.key} row={r} named={r.key === named}><Settle s={s} wallet={wallet} row={r} done={reload} /></InvoiceLine>)}</div>
        </section>
      )}
    </>
  );
}

function Confirm({ s, wallet, request: { claim, seller }, done }: { s: Session; wallet: Wallet; request: Request; done: (hash: string) => void }) {
  const task = useTask();
  return (
    <article className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4">
      <h3 className="figure text-xl">{money(claim.face, claim.currency)}</h3>
      <p className="text-ink-2">To <Id value={seller} kind={seller.startsWith('C') ? 'contract' : 'account'} />, due {day(claim.due)}</p>
      <div className="ml-auto">
        <TaskButton task={task} name="ack" busyText="Confirming…" onRun={async () => {
          const { hash } = await act(s, wallet, 'ack', {
            buyer: wallet.address,
            claim: { seller: claim.seller, invoice_ref: fromHex(claim.invoice_ref), face: BigInt(claim.face), currency: claim.currency, due: BigInt(claim.due) },
          });
          done(hash);
        }}>I owe this</TaskButton>
      </div>
      {task.error && <p role="alert" className="basis-full text-red">{task.error}</p>}
    </article>
  );
}

function Settle({ s, wallet, row, named, done }: { s: Session; wallet: Wallet; row: Row; named?: boolean; done: (outcome: Outcome) => void }) {
  const task = useTask();
  const left = BigInt(row.owed) - BigInt(row.paid);
  const [text, setText] = useState(() => amount(left, 7, 7).replace(/,/g, ''));
  const open = row.status === Status.Pledged || row.status === Status.PartiallyPaid;
  const units = parseAmount(text, 7);
  return (
    <div className="grid gap-3">
      {row.owner && <p className="text-[0.95rem]">Owned by <Id value={row.owner} kind={row.owner.startsWith('C') ? 'contract' : 'account'} />. Your payment goes there.</p>}
      {row.status === Status.Registered && <p className="text-[0.95rem]">Not financed yet, so there is nothing to pay here.</p>}
      <div className="flex flex-wrap items-end gap-3">
        {open && (
          <>
            <label className="field"><span>Payment in USDC</span><input className="input figure w-44!" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} /></label>
            <TaskButton task={task} name="pay" busyText="Paying…" disabled={!units} onRun={async () => {
              const { value, hash } = await act<bigint>(s, wallet, 'pay', { payer: wallet.address, key: fromHex(row.key), amount: units, token: row.token });
              done({ text: `Paid ${amount(value)} USDC to the owner of the invoice.`, hash, key: row.key, closed: value === left });
            }}>Pay the owner</TaskButton>
          </>
        )}
        {named && (open || row.status === Status.Registered) && (
          <TaskButton task={task} name="dispute" busyText="Sending…" className="btn btn-line" onRun={async () => {
            if (!confirm('Dispute this invoice? Financing and payment stop until the arbiter decides.')) return;
            const { hash } = await act(s, wallet, 'dispute', { buyer: wallet.address, key: fromHex(row.key), reason: 'goods' });
            done({ text: 'Disputed. Nobody can finance or collect this invoice until the arbiter decides.', hash, key: row.key });
          }}>Dispute</TaskButton>
        )}
      </div>
      {task.error && <p role="alert" className="text-red">{task.error}</p>}
    </div>
  );
}
