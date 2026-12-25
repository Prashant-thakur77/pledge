'use client';
import { useEffect, useRef, useState } from 'react';
import { type Buyer, buyerFrom, buyerLink, isBuyer, keptBuyer } from '@/lib/private';
import { Notice } from './ui';

/** For the seller: a link that shows one financier who the buyer is. With `buyerRef`, only if that is the buyer this browser remembers. */
export function ShareBuyer({ id, buyerRef }: { id: string; buyerRef?: string | null }) {
  const [buyer, setBuyer] = useState<Buyer>();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    setBuyer(keptBuyer(id));
  }, [id]);
  if (!buyer || (buyerRef && !isBuyer(buyerRef, buyer))) return null;
  const link = buyerLink(location.origin, id, buyer);
  return (
    <div className="mb-3 grid gap-2">
      <p className="text-[0.95rem] text-ink-2">
        The buyer is hidden. Send this link to a financier to show who it is. Only this browser has the secret in it, so
        keep a copy.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn btn-line btn-small"
          onClick={() =>
            navigator.clipboard?.writeText(link).then(
              () => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              },
              () => undefined,
            )
          }
        >
          Copy the link that shows the buyer
        </button>
        <a className="link" href={link} target="_blank" rel="noreferrer">
          Open it<span className="sr-only"> (opens in a new tab)</span>
        </a>
        {copied && (
          <span role="status" className="text-ok">
            Copied
          </span>
        )}
      </div>
    </div>
  );
}

/** For the financier: compares a tax number and the seller's secret with the record. */
export function HiddenBuyer({ buyerRef }: { buyerRef: string }) {
  const [id, setId] = useState('');
  const [secret, setSecret] = useState('');
  const [answer, setAnswer] = useState<{ id: string; ok: boolean }>();
  const panel = useRef<HTMLElement>(null);
  const check = (b: Buyer) => setAnswer({ id: b.id, ok: isBuyer(buyerRef, b) });
  useEffect(() => {
    const read = () => {
      const given = buyerFrom(location.hash);
      if (!given) return;
      setId(given.id);
      setSecret(given.secret);
      setAnswer({ id: given.id, ok: isBuyer(buyerRef, given) });
      // Whoever opens such a link wants this answer first.
      panel.current?.scrollIntoView({ block: 'center' });
    };
    read();
    addEventListener('hashchange', read);
    return () => removeEventListener('hashchange', read);
  }, [buyerRef]);
  return (
    <section ref={panel} className="mt-12 scroll-mt-28" aria-labelledby="hidden-buyer">
      <h3 id="hidden-buyer" className="text-[1.4rem]">
        Who is the buyer?
      </h3>
      <p className="mt-2 max-w-[60ch] text-ink-2">
        The record does not say: the seller hid the buyer, or the buyer is abroad and has no Indian tax number. A seller
        who hid it can give you the tax number and a secret. This page compares them with the record, and sends neither
        of them anywhere.
      </p>
      <form
        className="mt-5 grid max-w-2xl gap-4 sm:grid-cols-[1fr_1.4fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          check({ id: id.trim().toUpperCase(), secret: secret.trim().toLowerCase() });
        }}
      >
        <label className="field">
          <span>Buyer&rsquo;s tax number</span>
          <input
            className="input mono text-[0.85rem]!"
            value={id}
            onChange={(e) => setId(e.target.value)}
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <label className="field">
          <span>Secret from the seller</span>
          <input
            className="input mono text-[0.85rem]!"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <button className="btn btn-line" type="submit" disabled={!id.trim() || !secret.trim()}>
          Compare
        </button>
      </form>
      {answer && (
        <div className="mt-4 max-w-2xl">
          <Notice tone={answer.ok ? 'good' : 'bad'}>
            {answer.ok ? (
              <>
                The buyer is <strong className="mono">{answer.id}</strong>. The tax number and the secret match this
                record.
              </>
            ) : (
              'This is not the buyer on this record, or the secret is wrong.'
            )}
          </Notice>
        </div>
      )}
    </section>
  );
}
