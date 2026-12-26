'use client';
import { sha256, toHex, utf8 } from '@pledge/sdk';
import type { Wallet } from '@pledge/wallet';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AddressHint, AmountHint, Notice, TaskButton, useTask } from '@/components/ui';
import { parseAmount } from '@/lib/format';
import { inTwoMonths } from '@/lib/play';
import { post } from '@/lib/post';
import { isAddress, useSession } from '@/lib/session';

/** Asks a buyer to sign for a debt, which registers the invoice without any document. */
export function AskBuyer({ wallet }: { wallet: Wallet }) {
  const { session } = useSession();
  const task = useTask();
  const [buyer, setBuyer] = useState('');
  const [number, setNumber] = useState('');
  const [face, setFace] = useState('');
  const [sent, setSent] = useState(false);
  /** What the request in the form was sent with. If its answer is lost, the next press must send the same request, not a second one. */
  const drawn = useRef<{ for: string; salt: Uint8Array; due: number }>(undefined);
  const demoBuyer = session?.wallets.buyer?.address;
  useEffect(() => {
    if (demoBuyer) setBuyer((b) => b || demoBuyer);
  }, [demoBuyer]);
  const units = parseAmount(face, 2);
  const submit = async () => {
    const form = JSON.stringify([buyer.trim(), number.trim(), String(units)]);
    if (drawn.current?.for !== form)
      drawn.current = { for: form, salt: crypto.getRandomValues(new Uint8Array(16)), due: Number(inTwoMonths()) };
    const { salt, due } = drawn.current;
    setSent(false);
    await post('/api/ack-requests', {
      buyer: buyer.trim(),
      seller: wallet.address,
      invoice_ref: toHex(sha256(salt, utf8(number.trim()))),
      face: String(units),
      currency: 'USD',
      due,
    });
    drawn.current = undefined;
    setSent(true);
    // A second press would send the buyer a second request for the same invoice.
    setNumber('');
    setFace('');
  };
  return (
    <div className="grid max-w-xl gap-5">
      <p>
        The buyer signs for the debt, which registers the invoice for you. It works in any country, and gives them 60
        days to pay.
      </p>
      <label className="field">
        <span>Buyer&rsquo;s account</span>
        <input className="input mono text-[0.85rem]!" value={buyer} onChange={(e) => setBuyer(e.target.value)} />
        <small className="text-ink-2">
          {demoBuyer ? (
            'Filled in with the buyer account in this browser.'
          ) : (
            <>
              To play both sides, open an account on the{' '}
              <Link className="link" href="/buyer">
                buyer page
              </Link>{' '}
              first.
            </>
          )}
        </small>
      </label>
      <AddressHint text={buyer} />
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="field">
          <span>Invoice number</span>
          <input className="input" value={number} onChange={(e) => setNumber(e.target.value)} />
          <small className="text-ink-2">The buyer gets only a hash of it, so tell them which invoice you mean.</small>
        </label>
        <label className="field">
          <span>Amount in USD</span>
          <input className="input figure" inputMode="decimal" value={face} onChange={(e) => setFace(e.target.value)} />
        </label>
      </div>
      <AmountHint text={face} decimals={2} />
      <div>
        <TaskButton
          task={task}
          name="ask"
          busyText="Sending…"
          disabled={!isAddress(buyer.trim()) || !number.trim() || !units}
          onRun={submit}
        >
          Send to the buyer
        </TaskButton>
      </div>
      {task.error && <Notice tone="bad">{task.error}</Notice>}
      {sent && (
        <Notice tone="good">
          Sent. The buyer sees it on the{' '}
          <Link className="link" href="/buyer">
            buyer page
          </Link>{' '}
          and confirms with one signature.
        </Notice>
      )}
    </div>
  );
}
