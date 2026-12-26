import type { Metadata } from 'next';
import Link from 'next/link';
import { Reveal, SectionHead } from '@/components/reveal';
import { Run } from '@/components/run';
import { PageHead } from '@/components/ui';
import { count } from '@/lib/format';
import { hiddenSale, privateRegister } from '@/lib/results';
import { Walk } from './walk';

export const metadata: Metadata = {
  title: 'Hide your customer',
  description:
    'Register an invoice on a public ledger without showing who has to pay it, then search the ledger for the name. The contract still refuses the second sale.',
};

const { cost, proof, browser, transaction } = privateRegister;
const { first, second, download_bytes } = browser.one_thread;
const megabytes = Math.round((download_bytes.prover + download_bytes.public_setup) / 1e6).toString();
const seconds = (ms: number) => (ms / 1000).toFixed(1);

const FIGURES = [
  [
    `${cost.by_proof_percent_of_limit}%`,
    'of what one transaction may compute is enough to check the proof inside the contract',
  ],
  [count(proof.bytes), 'bytes is the whole proof. It says nothing about the customer'],
  [
    `${seconds(second.total_ms)} s`,
    `to make a proof in a desktop browser, after ${seconds(first.total_ms)} seconds for the first one`,
  ],
] as const;

/** A line of the recorded run as a sentence of this page. */
const line = (t: string) => t[0]!.toUpperCase() + t.slice(1).replace(/'/g, '’');

export default function Page() {
  return (
    <>
      <PageHead title="Hide your customer">
        <p>
          A register against double selling is public. Your customers need not be. You register an invoice on
          Stellar&rsquo;s test network without showing who has to pay it, search the ledger for the name yourself, and
          then try to sell the invoice twice all the same.
        </p>
      </PageHead>
      <Walk megabytes={megabytes} seconds={seconds(first.total_ms)} />

      <Reveal as="section" className="wrap grid gap-12 pt-28 lg:grid-cols-[0.8fr_1.2fr]" aria-labelledby="says">
        <div>
          <SectionHead tag="The proof" id="says" className="max-w-[14ch]">
            What the contract learns
          </SectionHead>
          <p className="lead mt-5 max-w-[42ch] text-ink-2">
            Your browser holds the invoice and proves five things about it. The contract checks the proof itself, in the
            call that stores the record.
          </p>
          <p className="mt-6">
            <a className="link" href="https://github.com/Prashant-thakur77/pledge/blob/main/docs/privacy.md">
              How it is built, and its limits
            </a>
          </p>
        </div>
        <ol className="sheet rows self-start">
          {[
            'The government’s key signed this invoice. Here it is a TEST key.',
            'The key in the register comes from its reference number, as it does with the QR code. So one invoice can never have two records.',
            'It is an invoice, for this amount, signed at this time.',
            'The seller’s tax number belongs to the account that registers it.',
            'The customer’s tax number, mixed with a secret that only the seller has, gives this other number. With the secret, the seller can show one financier who the customer is.',
          ].map((t, i) => (
            <li key={t} className="grid grid-cols-[2rem_1fr] px-5 py-4">
              <span className="figure font-semibold">{i + 1}</span>
              <span>{t}</span>
            </li>
          ))}
        </ol>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="open">
        <SectionHead tag="Plainly" id="open" className="max-w-[18ch]">
          What it hides, and what it does not
        </SectionHead>
        <p className="lead mt-5 max-w-[58ch] text-ink-2">
          It hides who the customer is. It does not hide that there is an invoice, or how large it is: the contract
          needs the amount to limit the advance.
        </p>
        <div className="mt-9 grid gap-8 md:grid-cols-2">
          {(
            [
              ['Not in the transaction', transaction.does_not_contain],
              ['In it, for anybody to read', transaction.shows],
            ] as const
          ).map(([title, list]) => (
            <div key={title} className="sheet px-5 py-5">
              <h3>{title}</h3>
              <ul className="rows mt-3">
                {list.map((t) => (
                  <li key={t} className="py-2">
                    {line(t)}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <ul className="mt-8 grid max-w-[68ch] list-disc gap-2 pl-5">
          <li>
            Somebody who already suspects a seller&rsquo;s tax number can test it, because its hash uses a public salt.
          </li>
          <li>Your account is the same on all your invoices, so they can be counted.</li>
          <li>A hidden customer cannot dispute the invoice in the register, and builds no payment record there.</li>
          <li>
            Making a proof took about {count(browser.one_thread.renderer_peak_mb)} MB of memory in a desktop browser. We
            have not measured a phone.
          </li>
          <li>
            Neither the circuit nor the verifier has had an outside audit, and the verifier library is a beta release.
          </li>
        </ul>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="recorded">
        <SectionHead tag="Recorded" id="recorded" className="max-w-[18ch]">
          The same, run by a script
        </SectionHead>
        <p className="lead mt-5 max-w-[58ch] text-ink-2">
          One hidden invoice went through the register that this site uses. It was refused when the seller brought it
          back with its QR code, and again when a second financier wanted it. Nobody has paid it, so the register still
          gives the same answer.
        </p>
        <Run name="The hidden sale" steps={hiddenSale.steps} open />
        <h3 className="mt-14">Measured on a register of its own</h3>
        <dl className="mt-6 grid gap-8 md:grid-cols-3">
          {FIGURES.map(([n, what]) => (
            <div key={what} className="border-t-2 border-ink pt-4">
              <dt className="sr-only">Measured</dt>
              <dd>
                <span className="figure block font-display text-[2.6rem] leading-none">{n}</span>
                <span className="mt-2 block max-w-[34ch] text-ink-2">{what}</span>
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-8 max-w-[62ch]">
          That run also raised the amount shown beside the proof, and the contract refused it. In the end the buyer paid
          the invoice like any other.
        </p>
        <Run name="The measured run" steps={privateRegister.steps} />
        <p className="mt-6">
          <Link className="link" href="/twice">
            See what a second sale costs without a register
          </Link>
        </p>
      </Reveal>
    </>
  );
}
