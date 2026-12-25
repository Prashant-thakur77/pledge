import { readFileSync } from 'node:fs';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHead } from '@/components/ui';
import { Desk } from './desk';

export const metadata: Metadata = {
  title: 'Check a pile',
  description:
    'Check a pile of Indian e-invoices in your browser: real signatures, altered amounts, copies, and who already holds them.',
};
export default function Page() {
  const sample = readFileSync(`${process.cwd()}/../../fixtures/in/nic_published_sample.jwt`, 'utf8').trim();
  return (
    <>
      <PageHead title="Check a pile of invoices">
        <p>
          For lenders. It works today on real Indian e-invoices from the two government portals. Drop them in, as PDFs
          or photos: your browser checks each signature, finds changed amounts and copies, and asks the register who
          holds them. Nothing to install, and the files stay with you.
        </p>
      </PageHead>
      <Desk sample={sample} />
      <section
        className="wrap mt-20 grid gap-10 md:grid-cols-2"
        aria-label="What it does with your files, and its limits"
      >
        <div>
          <h2 className="text-[1.7rem]!">What leaves your computer</h2>
          <p className="mt-3 max-w-[52ch] text-ink-2">
            One fingerprint for each invoice, sent to Stellar&rsquo;s public test server to ask whether the register
            holds it, and the name of the key that signed it. The files, the companies and the amounts are not sent to
            anyone. Our own server is not asked.
          </p>
          <p className="mt-3 max-w-[52ch] text-ink-2">
            The keys come from the contract, and the rules are the contract&rsquo;s own.{' '}
            <a
              className="link text-ink"
              href="https://github.com/Prashant-thakur77/pledge/blob/main/fixtures/checks.json"
            >
              The same cases
            </a>{' '}
            test both, so they give the same answers.
          </p>
        </div>
        <div>
          <h2 className="text-[1.7rem]!">What it cannot see</h2>
          <ul className="mt-3 grid max-w-[52ch] gap-2 text-ink-2">
            <li>A sale that never happened. The government signs what the seller reports, so ask the buyer too.</li>
            <li>An invoice that its seller cancelled at the portal on the first day. The printed code stays valid.</li>
            <li>
              A lender who holds the invoice and does not use this register. Outside this project nobody uses it yet.
            </li>
            <li>The signatures of private invoice portals. The register does not hold their keys.</li>
          </ul>
          <p className="mt-4">
            <Link className="link" href="/build">
              Ask the same questions from your own system
            </Link>
          </p>
        </div>
      </section>
    </>
  );
}
