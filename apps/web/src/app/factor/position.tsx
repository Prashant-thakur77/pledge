'use client';
import { Status, fromHex } from '@pledge/sdk';
import type { Wallet } from '@pledge/wallet';
import { useState } from 'react';
import { AddressHint, TaskButton, TaskError, useTask } from '@/components/ui';
import { short } from '@/lib/format';
import { address, bytes32, call, explainNotes } from '@/lib/market';
import { noteAddress } from '@/lib/note-address';
import type { Row } from '@/lib/records';
import { seenThrough } from '@/lib/recover';
import { type Session, act, byBank, canHold, isAddress } from '@/lib/session';
import { CoverActions, type Covered } from './cover';

type Handed = (text: string, hash: string, /** True if it was split into notes. */ notes?: boolean) => void;

/** What the holder of an open invoice can do with it. */
export function Position({
  s,
  wallet,
  row,
  covered,
  handed,
}: {
  s: Session;
  wallet: Wallet;
  row: Row;
  covered: Covered;
  handed: Handed;
}) {
  const [insured, setInsured] = useState(false);
  return (
    <>
      {s.config.cover && row.token === s.config.tokens.USDC && (
        <CoverActions
          s={s}
          wallet={wallet}
          row={row}
          unseen={byBank(s.config, row)}
          insured={setInsured}
          done={covered}
        />
      )}
      <Holding s={s} wallet={wallet} row={row} insured={insured} done={handed} />
    </>
  );
}

function Holding({
  s,
  wallet,
  row,
  insured,
  done,
}: {
  s: Session;
  wallet: Wallet;
  row: Row;
  insured: boolean;
  done: Handed;
}) {
  const task = useTask();
  const [to, setTo] = useState('');
  return (
    <details>
      <summary className="link inline-flex min-h-11 items-center">Sell, split or close this position</summary>
      <p className="mt-1 max-w-[68ch] text-[0.95rem] text-ink-2">
        Handing it over moves no money here, so agree on the price with the new owner first.
        {insured && (
          <strong className="text-ink"> Your cover ends if you hand this invoice over, split it or close it.</strong>
        )}
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="field grow">
          <span>New owner&rsquo;s account</span>
          <input
            className="input mono text-[0.85rem]!"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <TaskButton
          task={task}
          name="sell"
          busyText="Transferring…"
          className="btn btn-line"
          disabled={!isAddress(to.trim())}
          onRun={async () => {
            const owner = to.trim();
            if (row.token && !(await canHold(s, row.token, owner)))
              throw new Error('That account cannot receive USDC, so the buyer could never pay it. Nothing was sent.');
            const { hash } = await seenThrough(
              s,
              row.key,
              { shown: (r) => r.owner === owner, event: 'transferred' },
              () =>
                act(s, wallet, 'transfer_pledge', {
                  owner: wallet.address,
                  key: fromHex(row.key),
                  new_owner: owner,
                }),
            );
            done(`Handed over to ${short(owner)}. The buyer’s payment now goes there.`, hash);
          }}
        >
          Transfer it
        </TaskButton>
        {s.config.notes && (
          <TaskButton
            task={task}
            name="notes"
            busyText="Making the notes…"
            className="btn btn-line"
            onRun={async () => {
              const factory = s.config.notes!;
              const notes = noteAddress(factory, row.key, s.net.passphrase);
              const { hash } = await seenThrough(
                s,
                row.key,
                { shown: (r) => r.owner === notes, event: 'transferred' },
                () => call(s, wallet, factory, 'issue', [address(wallet.address), bytes32(row.key)], explainNotes),
              );
              done(
                'Split into notes, one for each USDC still owed. They are in the list “Your notes” below.',
                hash,
                true,
              );
            }}
          >
            Split it into notes
          </TaskButton>
        )}
        <TaskButton
          task={task}
          name="close"
          busyText="Closing…"
          className="btn btn-line"
          onRun={async () => {
            if (!confirm('Close this position? The invoice can never be financed or paid here again.')) return;
            const { hash } = await seenThrough(
              s,
              row.key,
              { shown: (r) => r.status === Status.Released, event: 'closed' },
              () => act(s, wallet, 'release', { owner: wallet.address, key: fromHex(row.key) }),
            );
            done('Closed. Nobody can finance or pay this invoice here again.', hash);
          }}
        >
          Close as settled elsewhere
        </TaskButton>
        <AddressHint text={to} />
      </div>
      <TaskError task={task} className="mt-2" />
    </details>
  );
}
