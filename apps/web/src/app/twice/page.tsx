import type { Metadata } from 'next';
import { readFileSync } from 'node:fs';
import Link from 'next/link';
import { Race } from '@/components/race';
import { Reveal, SectionHead } from '@/components/reveal';
import { Run } from '@/components/run';
import { PageHead } from '@/components/ui';
import { race, twoLenders } from '@/lib/results';
import { Rounds } from './rounds';

export const metadata: Metadata = {
  title: 'Cheat two lenders',
  description:
    'Sell one invoice to two lending apps on the test network: first when each keeps its own list, then when both also take it in the register.',
};

/** How long the lenders of each race took to send their payments. */
const sent = race.runs.map((r) => r.sent_within_ms);
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} seconds`;

/** The part of the deployed contract that runs only in the second round, read from its source. */
function difference(): string {
  const source = readFileSync(`${process.cwd()}/../../contracts/example-lender/src/lib.rs`, 'utf8');
  const part = /^ {8}if t\.shared \{\n[\s\S]*?^ {8}\}\n/m.exec(source)?.[0];
  if (!part) throw new Error('The example contract no longer has the part that this page shows.');
  return part
    .replace(/^ {8}/gm, '')
    .replace(/^\s*\/\/.*\n/gm, '')
    .trimEnd();
}

export default function Page() {
  return (
    <>
      <PageHead title="Cheat two lenders">
        <p>
          You are the seller, and you sell one invoice twice. The two lending apps are real contracts on Stellar&rsquo;s
          test network, written for this project as an example. In the first round each app keeps its own list of what
          it bought. In the second round the same code also takes the invoice in the register before it pays. No wallet,
          nothing to install.
        </p>
      </PageHead>
      <Rounds
        recordedRefusal={twoLenders.steps.find((s) => s.outcome === 'AlreadyPledged')?.link}
        terms={twoLenders.terms}
      />

      <Reveal as="section" className="wrap grid gap-12 pt-28 lg:grid-cols-[0.8fr_1.2fr]" aria-labelledby="line">
        <div>
          <SectionHead tag="The difference" id="line" className="max-w-[14ch]">
            What changed between the rounds
          </SectionHead>
          <p className="lead mt-5 max-w-[42ch] text-ink-2">
            All four apps run the same code, and all four read from the register that the signature on the invoice is
            genuine. In the two apps of round two this part is switched on as well. It runs just before the app pays, in
            the same transaction.
          </p>
          <p className="mt-6 max-w-[48ch]">
            The register protects the apps that ask it. An app that keeps to its own list can still be sold an invoice
            that is locked here, and it will not know.
          </p>
          <p className="mt-6 flex flex-wrap gap-x-8 gap-y-2">
            <Link className="link" href="/build">
              Add it to your own contract
            </Link>
            <a
              className="link"
              href="https://github.com/Prashant-thakur77/pledge/blob/main/contracts/example-lender/src/lib.rs"
            >
              The whole contract
            </a>
          </p>
        </div>
        <pre
          tabIndex={0}
          aria-label="Rust"
          className="on-night self-start overflow-x-auto bg-night p-6 font-mono text-[0.78rem] leading-[1.9] text-paper"
        >
          <code>{difference()}</code>
        </pre>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="race">
        <SectionHead tag="All at once" id="race" className="max-w-[18ch]">
          What if {race.lenders} lenders pay at once?
        </SectionHead>
        <p className="lead mt-5 max-w-[60ch] text-ink-2">
          A list that only answers questions would tell all {race.lenders} of them that the invoice is free. So did
          ours. But here the payment itself takes the invoice: the ledger puts the payments in a row, the first one
          wins, and the money of the others never leaves their accounts.
        </p>
        <div className="mt-9">
          <Race />
        </div>
        <p className="mt-5 max-w-[68ch]">
          We held {race.races} such races. The lenders sent their payments within {seconds(Math.min(...sent))} in the
          closest one, shown here, and within {seconds(Math.max(...sent))} in the slowest. {race.paid} payments were
          accepted and {race.refused} were refused. Together the lenders offered {race.offered_usdc.toFixed(2)} USDC,
          and the seller got {race.moved_usdc.toFixed(2)}.{' '}
          <a
            className="link"
            href="https://github.com/Prashant-thakur77/pledge/blob/main/docs/evaluation.md#twenty-lenders-at-once"
          >
            All of them, and how to repeat it
          </a>
        </p>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="recorded">
        <SectionHead tag="Recorded" id="recorded" className="max-w-[18ch]">
          The same two rounds, run by a script
        </SectionHead>
        <p className="lead mt-5 max-w-[56ch] text-ink-2">
          Without the register the two apps paid {twoLenders.without.paid_usdc.toFixed(3)} USDC for one invoice. With it
          they paid {twoLenders.with.paid_usdc.toFixed(3)} USDC, and the refused app&rsquo;s balance did not move.
        </p>
        <Run name="The recorded run" steps={twoLenders.steps} />
        <p className="mt-6">
          <Link className="link" href="/try">
            Play the whole life of one invoice, with the financiers and the buyer as people
          </Link>
        </p>
      </Reveal>
    </>
  );
}
