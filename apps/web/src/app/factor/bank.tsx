'use client';
// For a financier who pays the seller outside the ledger. The register sees that the invoice is taken, and not the money.
import { fromHex } from '@pledge/sdk';
import type { Wallet } from '@pledge/wallet';
import { Id, Mock, TaskButton, useTask } from '@/components/ui';
import type { Receipt } from '@/lib/contract';
import { atMost } from '@/lib/format';
import { onceMore, saleTo } from '@/lib/play';
import type { Row } from '@/lib/records';
import { type Session, act } from '@/lib/session';

export function ByBank({
  s,
  wallet,
  row,
  task,
  named,
  advance,
  owed,
  minLevel,
  reload,
  done,
}: {
  s: Session;
  wallet: Wallet;
  row: Row;
  task: ReturnType<typeof useTask>;
  /** The offer is made to this account alone. */ named: boolean;
  advance?: bigint;
  owed?: bigint;
  minLevel: number;
  reload: () => Promise<void>;
  done: (text: string, hash: string, advance: string) => void;
}) {
  const lock = async () => {
    const key = fromHex(row.key);
    const { value, hash } = await onceMore(
      2,
      () => saleTo(s, key, wallet.address),
      () =>
        act<Receipt>(s, wallet, 'lock', {
          caller: wallet.address,
          key,
          owner: wallet.address,
          advance,
          token: s.config.tokens.USDC,
          min_level: minLevel,
        }),
    );
    done(
      `Yours, and nobody else can take it. No money moved here: pay the seller ${atMost(value.advance)} USDC, or the same in their money, by bank. If the buyer pays you by bank too, close the invoice under “Yours”.`,
      hash,
      String(value.advance),
    );
  };
  const offerToMe = async () => {
    const r = await fetch('/api/demo/offer', { method: 'POST', body: JSON.stringify({ only: wallet.address }) });
    const a = (await r.json()) as { success: boolean; error?: string };
    if (!a.success) throw new Error(a.error);
    await new Promise((wait) => setTimeout(wait, 6000));
    await reload();
  };
  return (
    <details open={named}>
      <summary className="link min-h-11 w-fit cursor-pointer content-center">Pay the seller by bank instead</summary>
      <div className="mt-1 grid max-w-[68ch] justify-items-start gap-3 text-[0.95rem]">
        {named ? (
          <>
            <p>
              This seller offered the invoice to you alone. So you can take it here and send the money by bank, as the
              two of you agreed. The register cannot see a bank payment: it only writes down that the invoice is taken.
            </p>
            <TaskButton
              task={task}
              name="bank"
              busyText="Taking it…"
              className="btn btn-line btn-small"
              disabled={!advance || !owed || advance > owed}
              onRun={lock}
            >
              Take it, and pay by bank
            </TaskButton>
          </>
        ) : (
          <>
            <p>
              Then the seller has to name your account in the offer, because the register cannot see a bank payment.
              Send them your address (press it to copy): <Id value={wallet.address} />.
            </p>
            {s.config.demo && (
              <span className="flex flex-wrap items-center gap-3">
                <TaskButton
                  task={task}
                  name="named"
                  busyText="The demo seller is registering one…"
                  className="btn btn-line btn-small"
                  onRun={offerToMe}
                >
                  Have the demo seller offer you one
                </TaskButton>
                <Mock />
              </span>
            )}
          </>
        )}
        {task.error && (
          <p role="alert" className="text-red">
            {task.refused && 'Refused. '}
            {task.error}
          </p>
        )}
      </div>
    </details>
  );
}
