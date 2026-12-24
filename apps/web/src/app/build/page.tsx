import type { Metadata } from 'next';
import Link from 'next/link';
import { TxLink as Tx } from '@/components/audit';
import { Reveal, SectionHead } from '@/components/reveal';
import { StoryHead } from '@/components/story';
import { LEVELS, amount, count, short, trimIds as trim } from '@/lib/format';
import { accountsLocal as al, accountsTestnet as at, cover, indexer, pool, x402 } from '@/lib/results';

export const metadata: Metadata = { title: 'Build', description: 'Call the register from your own contract, from JavaScript, or over HTTP with a paid check.' };

const GUIDE = 'https://github.com/Prashant-thakur77/pledge/blob/main/docs/integrate.md';
const ACCEPTED = new Set(['REGISTERED', 'PLEDGED', 'FINANCED', 'PAID']);
const ACCOUNTS_DOC = 'https://github.com/Prashant-thakur77/pledge/blob/main/docs/accounts.md';
const contract = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;

function AccountSteps({ steps }: { steps: typeof at.steps }) {
  return (
    <ol className="sheet rows mt-8">
      {steps.map((s) => {
        const refused = s.outcome.startsWith('REFUSED');
        return (
          <li key={s.step} className="rise grid gap-x-8 gap-y-1 px-5 py-4 md:grid-cols-[1fr_12rem_9rem] md:items-baseline">
            <span className="wrap-anywhere">{trim(s.step)}</span>
            <span className={`mono ${refused ? 'text-red' : s.outcome === 'ACKNOWLEDGED' ? 'text-ok' : ''}`}>{s.outcome}</span>
            {s.hash ? <span><Tx hash={s.hash} refused={refused} /></span> : <span className="text-ink-2">Not sent</span>}
          </li>
        );
      })}
    </ol>
  );
}

const RUST = `#[contractclient(name = "RegisterClient")]
pub trait Register {
    fn lock(env: Env, caller: Address, key: BytesN<32>, owner: Address,
            advance: i128, token: Address, min_level: u32) -> Map<Symbol, Val>;
    fn record(env: Env, key: BytesN<32>) -> Option<Map<Symbol, Val>>;
}

// Take the invoice before you pay. 3: signed by a government.
register.lock(&me, &key, &owner, &advance, &token, &3);
// ... then transfer the advance to the seller on record`;

const PASSPORT = `#[contractclient(name = "PassportClient")]
pub trait PassportReader {
    fn history(env: Env, subject: Subject) -> History;
}

// The register's buyer_ref: a hash, never the tax number.
let h = passport.history(&Subject::Buyer(buyer_ref));
// financed, paid_by_due, paid_late, overdue, disputed, ...
if h.overdue * 4 > h.financed { /* ask for more, or say no */ }`;

const JS = `import { connect, parseIndiaQr, checkFree } from '@pledge/sdk';

const registry = connect({ contractId, rpcUrl, networkPassphrase });
const { key } = parseIndiaQr(qrText);
if (await checkFree(registry, key)) {
  // nobody has financed it
}`;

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
          <p className="lead mt-5 max-w-[40ch] text-ink-2">Declare the two functions you call; your contract does not need our code. <code className="mono">lock</code> stops the whole transaction if the invoice is taken, unknown, disputed or weaker than you asked for.</p>
          <ol className="mt-8 grid gap-3 text-[0.98rem]">
            {['The seller must name your contract in its offer.', 'Pay the seller in the record, never an address a caller gives you.', 'The owner you set receives the buyer’s payment.', 'If the buyer pays some other way, call release.'].map((t, i) => (
              <li key={t} className="rise grid grid-cols-[2rem_1fr] border-t border-rule pt-3"><span className="figure text-ink-2">{i + 1}</span>{t}</li>
            ))}
          </ol>
        </div>
        <Code label="Rust">{RUST}</Code>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="pool">
        <SectionHead tag="Running on testnet" id="pool" className="max-w-[18ch]">Another contract already calls it</SectionHead>
        <p className="lead mt-5 max-w-[56ch] text-ink-2">An example lending pool written for this project takes the register&rsquo;s lock before it pays. The refused calls moved none of its money.</p>
        <ol className="sheet rows mt-10">
          {pool.steps.map((s) => (
            <li key={s.hash} className="rise grid gap-x-8 gap-y-1 px-5 py-4 md:grid-cols-[1fr_14rem_9rem] md:items-baseline">
              <span>{s.step}</span>
              <span className={`mono ${!ACCEPTED.has(s.outcome) ? 'text-red' : ['FINANCED', 'PLEDGED'].includes(s.outcome) ? 'text-taken' : ''}`}>{s.outcome}</span>
              <Tx hash={s.hash} refused={!ACCEPTED.has(s.outcome)} />
            </li>
          ))}
        </ol>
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
          <SectionHead tag="From JavaScript" id="js" className="max-w-[12ch]">The same check in a browser</SectionHead>
          <p className="lead mt-5 max-w-[40ch] text-ink-2"><code className="mono">@pledge/sdk</code> parses the document, derives the key and asks the contract. It lives in the repository and is not on npm.</p>
        </div>
        <Code label="TypeScript">{JS}</Code>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="http">
        <SectionHead tag="Over HTTP" id="http" className="max-w-[16ch]">A check an agent pays for itself</SectionHead>
        <div className="sheet rows mt-10">
          {[['GET /api/check/{key}', 'Is it free?', 'Nothing, with a rate limit'], ['GET /v1/check/{key}', 'Status, proof level, size and seller exposure as ranges', `${x402.price_usdc} USDC over x402`]].map(([req, what, price]) => (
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

      <Reveal as="section" className="wrap grid gap-12 pt-28 lg:grid-cols-[0.85fr_1.15fr]" aria-labelledby="agent">
        <div>
          <SectionHead tag="Contract account" id="agent" className="max-w-[13ch]">An agent that cannot overspend</SectionHead>
          <p className="lead mt-5 max-w-[42ch] text-ink-2">
            A program that buys checks can keep its money in a contract account. Its own key can only send USDC to listed payees, up
            to a daily limit; anything else needs the owner&rsquo;s key. On testnet it paid for a check from that account.
          </p>
          <dl className="mt-8 grid border-t border-ink text-[0.98rem]">
            {[['Agent key alone', 'USDC transfers to a listed payee'], ['Daily limit', `${at.agent_account_policy.daily_limit_usdc} USDC`], ['A day', at.agent_account_policy.day], ['Listed payees', String(at.agent_account_policy.payees.length)], ['Everything else', 'needs the owner key']].map(([k, v]) => (
              <div key={k} className="grid grid-cols-[10rem_1fr] border-b border-rule py-2.5"><dt className="text-ink-2">{k}</dt><dd>{v}</dd></div>
            ))}
          </dl>
          <p className="mt-6 text-[0.95rem] text-ink-2">Account <a className="link mono" href={contract(at.contracts.agent_account)}>{short(at.contracts.agent_account, 10)}</a></p>
        </div>
        <div className="self-start border-t-2 border-ink pt-5">
          <p className="tag">The paid check, paid by the account</p>
          <dl className="mt-5 grid gap-x-8 gap-y-6 sm:grid-cols-2">
            {[
              [`HTTP ${at.x402.status}`, `answer to GET /v1/check, after a ${at.x402.price_usdc} USDC payment over x402`],
              [short(at.x402.settled.payer, 6), 'the payer: the contract account, not a person’s key'],
              [`${amount(String(at.x402.spent_today_before))} → ${amount(String(at.x402.spent_today_after), 7, 3)}`, 'USDC the agent key had spent that day, before and after'],
              [LEVELS[at.x402.answer.level]?.name ?? at.x402.answer.level_name, 'what the check said about the invoice the post-quantum buyer confirmed'],
            ].map(([v, l]) => (
              <div key={l}><dt className="sr-only">{l}</dt><dd><span className="figure block text-[1.6rem] leading-tight font-semibold wrap-anywhere">{v}</span><span className="mt-2 block text-ink-2">{l}</span></dd></div>
            ))}
          </dl>
        </div>
      </Reveal>
      <div className="wrap"><AccountSteps steps={at.steps.slice(3)} /></div>

      <Reveal as="section" className="wrap grid gap-12 pt-28 lg:grid-cols-[0.85fr_1.15fr]" aria-labelledby="pq">
        <div>
          <SectionHead tag="Post-quantum" id="pq" className="max-w-[14ch]">A buyer who signs with ML-DSA-44</SectionHead>
          <p className="lead mt-5 max-w-[42ch] text-ink-2">
            The ed25519 keys behind ordinary Stellar accounts would fall to a large quantum computer. Protocol {at.protocol_version} added
            ML-DSA verification to the network, and a buyer account that uses it confirmed an invoice in the register. The same
            confirmation signed by another key was refused.
          </p>
          <p className="mt-6 text-[0.95rem] text-ink-2">Account <a className="link mono" href={contract(at.contracts.pq_account)}>{short(at.contracts.pq_account, 10)}</a></p>
        </div>
        <dl className="grid gap-x-10 gap-y-10 self-start sm:grid-cols-2">
          {(() => {
            const ack = at.steps.find((s) => s.outcome === 'ACKNOWLEDGED')!;
            return [
              [count(ack.instructions!), 'instructions for the whole confirmation on testnet'],
              [`${((ack.instructions! / al.tx_instruction_limit_testnet) * 100).toFixed(1)}%`, `of the ${count(al.tx_instruction_limit_testnet)} a transaction may use`],
              [`${count(al.ml_dsa_44.public_key_bytes)} B`, 'public key, stored in the account'],
              [`${count(al.ml_dsa_44.signature_bytes)} B`, 'signature, sent with every approval'],
            ];
          })().map(([v, l]) => (
            <div key={l} className="rise border-t-2 border-ink pt-4"><dt className="sr-only">{l}</dt><dd><span className="figure block text-[2.2rem] leading-none font-semibold [font-stretch:112%]">{v}</span><span className="mt-3 block text-ink-2">{l}</span></dd></div>
          ))}
        </dl>
      </Reveal>
      <div className="wrap">
        <AccountSteps steps={at.steps.slice(0, 3)} />
        <ul className="mt-8 grid max-w-[70ch] gap-3 text-ink-2">
          {at.caveats.map((c) => <li key={c} className="border-l-2 border-rule pl-4">{c}</li>)}
        </ul>
        <p className="mt-8 flex flex-wrap gap-x-8 gap-y-2">
          <a className="link" href={ACCOUNTS_DOC}>How the two accounts work, and what they do not protect against</a>
        </p>
        <p className="mt-4 text-ink-2">Repeat it: <code className="mono text-ink">node eval/accounts_check.ts testnet</code></p>
      </div>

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
