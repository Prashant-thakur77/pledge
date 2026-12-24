import type { Metadata } from 'next';
import { readFileSync } from 'node:fs';
import Link from 'next/link';
import { Reveal, SectionHead } from '@/components/reveal';
import { Run } from '@/components/run';
import { StoryHead } from '@/components/story';
import { count, short } from '@/lib/format';
import { accountsTestnet as at, cover, indexer, twoLenders, x402 } from '@/lib/results';

export const metadata: Metadata = { title: 'Build', description: 'Call the register from your own contract, from JavaScript, or over HTTP with a paid check.' };

const GUIDE = 'https://github.com/Prashant-thakur77/pledge/blob/main/docs/integrate.md';
const ACCOUNTS_DOC = 'https://github.com/Prashant-thakur77/pledge/blob/main/docs/accounts.md';
const contract = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;

/** The guide's two programs, which a test runs. */
const example = (file: string) => readFileSync(`${process.cwd()}/../../examples/${file}`, 'utf8').trim();

const PASSPORT = `#[contractclient(name = "PassportClient")]
pub trait PassportReader {
    fn history(env: Env, subject: Subject) -> History;
}

// The register's buyer_ref: a hash, never the tax number.
let h = passport.history(&Subject::Buyer(buyer_ref));
// financed, paid_by_due, paid_late, overdue, disputed, ...
if h.overdue * 4 > h.financed { /* ask for more, or say no */ }`;

const CHECK = `npx https://pledge.prashantthakur.dev/pledge-sdk.tgz key:${twoLenders.invoices.with}`;
const INSTALL = 'npm install https://pledge.prashantthakur.dev/pledge-sdk.tgz';

const Code = ({ children, label }: { children: string; label: string }) => (
  <pre tabIndex={0} aria-label={label} className="on-night self-start overflow-x-auto bg-night p-6 font-mono text-[0.78rem] leading-[1.9] text-paper"><code>{children}</code></pre>
);

export default function Build() {
  const paid = x402.applications.filter((a) => a.payment).length;
  return (
    <>
      <StoryHead tag="Build" title="Ask the register before you pay" seal="/build" ink="text-hundi">
        <p>A financing contract, a marketplace or a program can check an invoice here before money moves. Nobody needs permission, and reading is free.</p>
      </StoryHead>

      <Reveal as="section" className="wrap grid gap-12 lg:grid-cols-[0.8fr_1.2fr]" aria-labelledby="soroban">
        <div>
          <SectionHead tag="From a Soroban contract" id="soroban" className="max-w-[12ch]">One call before the transfer</SectionHead>
          <p className="lead mt-5 max-w-[40ch] text-ink-2">This is a whole contract that buys invoices with its own money, and our tests run it as printed. It declares the two functions it calls and needs none of our code. <code className="mono">lock</code> stops the whole transaction if the invoice is taken, unknown, disputed or weaker than you asked for.</p>
          <ol className="mt-8 grid gap-3 text-[0.98rem]">
            {['The seller must name your contract in its offer.', 'Pay the seller in the record, never an address a caller gives you.', 'The owner you set receives the buyer’s payment.', 'If the buyer pays some other way, call release.', 'To try yours, offer it an invoice on the seller desk.'].map((t, i) => (
              <li key={t} className="rise grid grid-cols-[2rem_1fr] border-t border-rule pt-3"><span className="figure text-ink-2">{i + 1}</span>{t}</li>
            ))}
          </ol>
        </div>
        <Code label="Rust">{`#![no_std]\n${example('financier.rs')}`}</Code>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="lenders">
        <SectionHead tag="Running on testnet" id="lenders" className="max-w-[20ch]">One lending app, with the call and without it</SectionHead>
        <p className="lead mt-5 max-w-[60ch] text-ink-2">
          This example lending app was written for this project. Without the call, two copies of it paid {twoLenders.without.paid_usdc.toFixed(2)} USDC for one invoice.
          With it they paid {twoLenders.with.paid_usdc.toFixed(2)} USDC, and the second copy was refused before its money moved.
        </p>
        <p className="mt-4 flex flex-wrap gap-x-8 gap-y-2">
          <Link className="link" href="/twice">Cheat both yourself</Link>
          <a className="link" href="https://github.com/Prashant-thakur77/pledge/blob/main/contracts/example-lender/src/lib.rs">Read the contract</a>
        </p>
        <div className="mt-6"><Run name="The recorded run" steps={twoLenders.steps} open /></div>
      </Reveal>

      <Reveal as="section" className="wrap grid gap-12 pt-28 lg:grid-cols-[0.8fr_1.2fr]" aria-labelledby="record">
        <div>
          <SectionHead tag="From a Soroban contract" id="record" className="max-w-[14ch]">Read a buyer&rsquo;s payment record</SectionHead>
          <p className="lead mt-5 max-w-[40ch] text-ink-2">
            The passport counts, for each buyer and each seller, the financed invoices paid by their due date, paid late, seen overdue or disputed.
            Every count comes from a reading of the register that anyone can make, and reading the record is free. It refuses an invoice that
            nobody but the seller vouches for, and it names a buyer only when a government signature or the buyer&rsquo;s own does.
          </p>
          <ul className="mt-8 grid gap-3 text-[0.98rem]">
            <li className="rise border-t border-rule pt-3">The <Link className="link" href="/market#cover">cover pool</Link> sets its rate from it, inside the same transaction as the sale.</li>
            <li className="rise border-t border-rule pt-3">The underwriting program declines a buyer late on more than a quarter of its invoices.</li>
            <li className="rise border-t border-rule pt-3">The <Link className="link" href="/explorer#party">explorer</Link> shows it for any buyer, by GSTIN, account or reference.</li>
          </ul>
          <p className="mt-6 text-[0.95rem] text-ink-2">Passport <a className="link mono" href={contract(cover.contracts.passport)}>{short(cover.contracts.passport)}</a></p>
        </div>
        <Code label="Rust, reading the passport">{PASSPORT}</Code>
      </Reveal>

      <Reveal as="section" className="wrap grid gap-12 pt-28 lg:grid-cols-[0.8fr_1.2fr]" aria-labelledby="js">
        <div>
          <SectionHead tag="From JavaScript" id="js" className="max-w-[12ch]">Ask it from your terminal</SectionHead>
          <p className="lead mt-5 max-w-[40ch] text-ink-2">One line, with nothing to install, no key and no account. Give it a signed QR code, an IRN, a Brazilian access key, or a list of them.</p>
          <p className="mt-6 max-w-[46ch]">It checks the signature on your machine and sends the register only a hash. It ends with an error if an invoice is taken or signed with a TEST key, so a script can stop before it pays. This one is a TEST invoice: <code className="mono">--allow-test</code> lets those pass while you try it.</p>
          <p className="mt-4 max-w-[46ch]">The same package is our client library, <code className="mono">@pledge/sdk</code>. This site serves it, because it is not on npm: <a className="link" href="https://github.com/Prashant-thakur77/pledge/tree/main/packages/sdk">its guide and code</a>. The program beside this text needs only Stellar&rsquo;s own client, which reads the register&rsquo;s functions from the ledger.</p>
        </div>
        <div className="grid min-w-0 content-start gap-5">
          <Code label="Terminal">{`${CHECK}\n\n# or in your own project\n${INSTALL}`}</Code>
          <Code label="JavaScript">{example('ask.mjs')}</Code>
        </div>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="http">
        <SectionHead tag="Over HTTP" id="http" className="max-w-[16ch]">A check an agent pays for itself</SectionHead>
        <div className="sheet rows mt-10">
          {[['GET /api/check/{key}', 'Free, taken, disputed, closed, or not registered', 'Nothing, with a rate limit'], ['GET /v1/check/{key}', 'Status, proof level, size and seller exposure as ranges', `${x402.price_usdc} USDC over x402`]].map(([req, what, price]) => (
            <div key={req} className="grid gap-x-8 gap-y-1 px-5 py-4 md:grid-cols-[16rem_1fr_14rem]"><span className="mono">{req}</span><span>{what}</span><span className="figure text-ink-2">{price}</span></div>
          ))}
        </div>
        <dl className="mt-12 grid gap-x-10 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
          {[
            [`${x402.confirmed_on_ledger} of ${x402.payments}`, 'paid checks by an underwriting program, confirmed on the ledger'],
            [`${x402.seconds.p50} s`, 'for half of the paid checks, payment included'],
            [`${x402.agent_xlm_spent} XLM`, 'spent by the program on fees: the facilitator paid them'],
            [`${paid} of ${x402.applications.length}`, 'applications decided after a paid check'],
          ].map(([v, l]) => (
            <div key={l} className="rise border-t-2 border-ink pt-4"><dt className="sr-only">{l}</dt><dd><span className="figure block text-[2.2rem] leading-none font-semibold [font-stretch:112%]">{v}</span><span className="mt-3 block text-ink-2">{l}</span></dd></div>
          ))}
        </dl>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="accounts">
        <SectionHead tag="Contract accounts" id="accounts" className="max-w-[18ch]">Accounts with rules of their own can use it too</SectionHead>
        <div className="mt-10 grid gap-10 text-lg md:grid-cols-2">
          <div className="rise">
            <h3>An agent that cannot overspend</h3>
            <p className="mt-2 max-w-[48ch] text-ink-2">Its key can only send USDC to listed payees, up to {at.agent_account_policy.daily_limit_usdc} USDC a day. Anything else needs the owner&rsquo;s key. On testnet it paid for a check from that account.</p>
          </div>
          <div className="rise">
            <h3>A buyer who signs with ML-DSA-44</h3>
            <p className="mt-2 max-w-[48ch] text-ink-2">A buyer&rsquo;s account checked a post-quantum signature and confirmed an invoice in the register. The same confirmation signed by another key was refused.</p>
          </div>
        </div>
        <p className="mt-8 flex flex-wrap gap-x-8 gap-y-2">
          <Link className="link" href="/evidence#accounts">Both runs on testnet</Link>
          <a className="link" href={ACCOUNTS_DOC}>How the two accounts work, and what they do not protect against</a>
        </p>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="index">
        <div className="max-w-[48rem]">
          <SectionHead tag="Events" id="index" className="max-w-[14ch]">An index you can rebuild from the chain</SectionHead>
          <p className="lead mt-5 max-w-[44ch] text-ink-2">The explorer reads the contract&rsquo;s events from Stellar RPC. After {count(indexer.operations)} random operations its index had {indexer.differences} differences from the chain.</p>
        </div>
        <div className="mt-8 flex flex-wrap items-center gap-x-8 gap-y-4">
          <a className="btn" href={GUIDE}>Read the integration guide</a>
          <Link className="link" href="/evidence">Every contract address and transaction</Link>
          <a className="link" href="https://github.com/Prashant-thakur77/pledge">Source code</a>
        </div>
      </Reveal>
    </>
  );
}
