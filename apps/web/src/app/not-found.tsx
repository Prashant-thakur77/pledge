import type { Metadata } from 'next';
import Link from 'next/link';
import { Seal } from '@/components/seal';

export const metadata: Metadata = { title: 'No line for this page' };

export default function NotFound() {
  return (
    <div className="wrap grid items-center gap-12 py-24 md:grid-cols-[1fr_auto] md:py-32">
      <div>
        <p className="tag">Not in the register</p>
        <h1 className="display mt-5 max-w-[11ch]">No line for this page</h1>
        <p className="lead mt-7 max-w-[40ch] text-ink-2">
          Nothing was registered under this address. If you were looking for an invoice, the explorer can find it by its
          key or document number.
        </p>
        <div className="mt-9 flex flex-wrap gap-3">
          <Link className="btn" href="/explorer">
            Look up an invoice
          </Link>
          <Link className="btn btn-line" href="/">
            Go to the start
          </Link>
        </div>
      </div>
      <div className="relative hidden md:block">
        <Seal id="404" size={240} engrave className="text-rule" />
        <span className="rubber absolute top-1/2 left-1/2 -translate-1/2 text-[1.4rem] text-red">Unknown</span>
      </div>
    </div>
  );
}
