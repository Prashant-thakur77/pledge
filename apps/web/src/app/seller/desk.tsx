'use client';
import { Status } from '@pledge/sdk';
import type { Wallet } from '@pledge/wallet';
import Link from 'next/link';
import { useState } from 'react';
import { WithAccount } from '@/components/account';
import { ShareBuyer } from '@/components/hidden-buyer';
import { InvoiceLine } from '@/components/invoice-line';
import { Id, Notice } from '@/components/ui';
import type { DocumentKind } from '@/lib/evidence';
import { DISPUTED, money } from '@/lib/format';
import { useRecent } from '@/lib/recent';
import { type Row, useApi } from '@/lib/records';
import { type Session, byBank } from '@/lib/session';
import { AskBuyer } from './ask';
import { Offer } from './offer';
import { RegisterForm } from './register';

type Kind = DocumentKind | 'ACK';
const KINDS: { kind: Kind; name: string; level: number }[] = [
  { kind: 'IN', name: 'India e-invoice', level: 3 },
  { kind: 'BR', name: 'Brazil NF-e', level: 2 },
  { kind: 'ACK', name: 'Ask the buyer to confirm', level: 1 },
  { kind: 'NONE', name: 'No proof', level: 0 },
];

export function SellerDesk() {
  return (
    <WithAccount
      desk="seller"
      why="The account owns your invoices and receives the advance."
      seal="/seller"
      steps={[
        'Open an account. Fees are paid for you.',
        'Register an invoice: paste a signed QR code or a document number, make a test invoice, or ask the buyer to confirm it.',
        'Offer it to every financier, or only to the vault, which finances it if it meets the vault’s rules.',
        'The first financier to take it pays your advance in the same transaction. After that the contract refuses everyone else.',
      ]}
    >
      {(s, wallet, { refresh }) => <Desk s={s} wallet={wallet} refresh={refresh} />}
    </WithAccount>
  );
}

function Desk({ s, wallet, refresh }: { s: Session; wallet: Wallet; refresh: () => void }) {
  const [kind, setKind] = useState<Kind>('IN');
  const mine = useApi<{ records: Row[] }>(`/api/records?seller=${wallet.address}&limit=50`, 8);
  const recent = useRecent(s);
  const invoices = recent.merge(mine.data?.records);
  const changed = async (key: string) => {
    await recent.refresh(key);
    void mine.reload();
  };
  const [paid, setPaid] = useState<{ key: string; usdc: string }>();
  const exposure = useApi<{ exposure: Record<string, string> }>(`/api/seller/${wallet.address}/exposure`, 15);
  const open = Object.entries(exposure.data?.exposure ?? {}).filter(([, v]) => v !== '0');
  return (
    <>
      <section className="wrap mt-12" aria-labelledby="register">
        <h2 id="register">Register an invoice</h2>
        <div
          role="tablist"
          aria-label="Kind of invoice"
          className="mt-6 flex flex-wrap gap-x-1 border-b-[3px] border-ink"
        >
          {KINDS.map((k) => (
            <button
              key={k.kind}
              role="tab"
              type="button"
              id={`tab-${k.kind}`}
              aria-controls="form"
              aria-selected={kind === k.kind}
              tabIndex={kind === k.kind ? 0 : -1}
              onClick={() => setKind(k.kind)}
              onKeyDown={(e) => {
                const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? KINDS.length - 1 : 0;
                if (!step) return;
                const next = KINDS[(KINDS.findIndex((x) => x.kind === kind) + step) % KINDS.length]!;
                setKind(next.kind);
                document.getElementById(`tab-${next.kind}`)?.focus();
              }}
              className="min-h-11 px-4 py-2 font-medium aria-selected:bg-ink aria-selected:text-white"
            >
              {k.name} <span className="opacity-75">L{k.level}</span>
            </button>
          ))}
        </div>
        <div id="form" role="tabpanel" aria-labelledby={`tab-${kind}`} className="sheet border-t-0! p-5 md:p-7">
          {kind === 'ACK' ? (
            <AskBuyer wallet={wallet} />
          ) : (
            <RegisterForm key={kind} kind={kind} s={s} wallet={wallet} done={changed} />
          )}
        </div>
      </section>

      <section className="wrap mt-16" aria-labelledby="mine">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <h2 id="mine">Your invoices</h2>
          <Link className="link" href="/withdraw">
            Withdraw USDC to a bank
          </Link>
        </div>
        {open.length > 0 && (
          <p className="mt-3 text-ink-2">
            Financed on an amount that no government has signed: {open.map(([c, v]) => money(v, c)).join(', ')}. Every
            financier can see this total.
          </p>
        )}
        {mine.error && (
          <div className="mt-4">
            <Notice tone="bad">{mine.error}</Notice>
          </div>
        )}
        {paid && (
          <div className="mt-4">
            <Notice tone="good">
              The vault paid you {paid.usdc} USDC for invoice <span className="mono">{paid.key.slice(0, 8)}</span>. It
              now holds the invoice, and the buyer&rsquo;s payment will go to its depositors.
            </Notice>
          </div>
        )}
        <div className="sheet rows mt-6">
          {invoices?.length === 0 && (
            <p className="px-5 py-6">Nothing here yet. Register an invoice above, and offer it from this list.</p>
          )}
          {invoices?.map((r) => (
            <InvoiceLine key={r.key} row={r}>
              <ShareBuyer id={r.key} buyerRef={r.buyer_ref} />
              {byBank(s.config, r) && r.status !== Status.Paid && (
                <p className="max-w-[68ch] text-[0.95rem]">
                  Taken by <Id value={r.owner!} kind="address" />, who pays you outside the register. We cannot see
                  whether they did, so look at your bank account.
                </p>
              )}
              {r.status === Status.Registered && (
                <Offer
                  s={s}
                  wallet={wallet}
                  row={r}
                  done={() => changed(r.key)}
                  financed={(usdc) => {
                    setPaid({ key: r.key, usdc });
                    refresh();
                  }}
                />
              )}
              {r.status === Status.Disputed && <p className="max-w-[68ch] text-[0.95rem]">{DISPUTED}</p>}
            </InvoiceLine>
          ))}
        </div>
      </section>
    </>
  );
}
