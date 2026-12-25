'use client';
// Shown in place of a page that broke. The header and the rest of the site stay.
import Link from 'next/link';
import { Seal } from '@/components/seal';

export default function Broken({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="wrap grid items-center gap-12 py-24 md:grid-cols-[1fr_auto] md:py-32">
      <div>
        <p className="tag">Our mistake</p>
        <h1 className="display mt-5 max-w-[12ch]">This page broke</h1>
        <p className="lead mt-7 max-w-[44ch] text-ink-2">
          Nothing was lost: every invoice and every payment is in the contract, not on this page. Load it again, or look
          the invoice up in the explorer.
        </p>
        <div className="mt-9 flex flex-wrap gap-3">
          <button type="button" className="btn" onClick={reset}>
            Load it again
          </button>
          <Link className="btn btn-line" href="/explorer">
            Look up an invoice
          </Link>
        </div>
      </div>
      <Seal id="500" size={240} engrave className="hidden text-rule md:block" />
    </div>
  );
}
