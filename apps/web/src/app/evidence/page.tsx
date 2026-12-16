import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import deployment from '../../../../../deployments/testnet.json';
import { PageHead } from '@/components/ui';
import { count } from '@/lib/format';
import { accessKeys, costs, dataset, indexer, passkey, pool, replay, rs256, withdrawal, x402 } from '@/lib/results';

export const metadata: Metadata = { title: 'Evidence', description: 'Contracts, transactions, measurements and everything that is simulated.' };

const explorer = (kind: string, id: string) => `https://stellar.expert/explorer/testnet/${kind}/${id}`;
const Out = ({ href, children }: { href: string; children: ReactNode }) => <a className="link break-all" href={href} target="_blank" rel="noreferrer">{children}</a>;
const Tx = ({ hash }: { hash: string }) => <Out href={explorer('tx', hash)}><span className="mono">{hash.slice(0, 10)}</span></Out>;

function Table({ label, head, rows }: { label: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="sheet mt-6 overflow-x-auto" tabIndex={0} role="region" aria-label={label}>
      <table className="w-full min-w-xl text-left">
        <thead><tr>{head.map((h) => <th key={h} scope="col" className="head border-b border-rule px-5 py-3">{h}</th>)}</tr></thead>
        <tbody className="rows">
          {rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={`px-5 py-3 align-top ${j > 0 ? 'figure' : ''}`}>{c}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}
const Section = ({ id, title, command, children }: { id: string; title: string; command?: string; children: ReactNode }) => (
  <section id={id} aria-labelledby={`${id}-title`} className="wrap pt-20">
    <h2 id={`${id}-title`}>{title}</h2>
    {children}
    {command && <p className="mt-4 text-ink-2">Repeat it: <code className="mono text-ink">{command}</code></p>}
  </section>
);

const OPERATIONS: Record<string, string> = {
  register_india: 'Register a government-signed invoice', register_brazil: 'Register a Brazilian NF-e', ack: 'Buyer confirms a debt', ask: 'Offer an invoice',
  pledge: 'Take an invoice and pay the advance', pay_part: 'Pay part of an invoice', pay_rest: 'Pay the rest', bump: 'Pay 120 days of storage',
};

export default function Evidence() {
  const jan = dataset.months['202401'];
  const { cost } = rs256.networks.testnet;
  return (
    <>
      <PageHead title="Check it yourself"><p>Every number here comes from a result file in the repository, written by the script named beside it.</p></PageHead>

      <Section id="contracts" title="Contracts on testnet">
        <dl className="sheet rows mt-6">
          {[['Invoice registry', deployment.registry], ['USDC (Circle)', deployment.tokens.USDC], ['EURC (Circle)', deployment.tokens.EURC],
            ['Exchange rates (Reflector)', deployment.reflector_fx], ['Rupee rate (MOCK)', deployment.mock_oracle]].map(([name, id]) => (
            <div key={name} className="grid gap-x-8 px-5 py-3 md:grid-cols-[16rem_1fr]"><dt>{name}</dt><dd><Out href={explorer('contract', id!)}><span className="mono">{id}</span></Out></dd></div>
          ))}
        </dl>
        <p className="mt-4 text-ink-2">Registry Wasm SHA-256: <span className="mono break-all text-ink">{deployment.wasm_hash}</span></p>
      </Section>

      <Section id="replay" title="One invoice, offered three times" command="node eval/replay.ts testnet">
        <Table label="Recorded run" head={['Step', 'Result', 'Transaction']} rows={replay.steps.map((s) => [s.step, s.outcome, <Tx key="t" hash={s.hash} />])} />
      </Section>

      <Section id="pool" title="Another contract uses the register" command="node eval/pool_check.ts testnet">
        <p className="mt-4 max-w-[64ch] text-lg">
          A separate lending pool, <Out href={explorer('contract', pool.pool)}><span className="mono">{pool.pool.slice(0, 10)}</span></Out>, takes the register&rsquo;s lock before it pays.
          It is an example written for this project. The refused calls moved none of its money.
        </p>
        <Table label="Example pool" head={['Step', 'Result', 'Transaction']} rows={pool.steps.map((s) => [s.step, s.outcome, <Tx key="t" hash={s.hash} />])} />
      </Section>

      <Section id="signature" title="Cost of checking a signature" command="node eval/bench_rs256.ts testnet">
        <p className="mt-4 max-w-[64ch] text-lg">
          One RSA-2048 check takes {count(cost.verify.instructions)} instructions, {cost.verify.percent_of_limit}% of what a transaction may use.
          Reading the invoice as well brings it to {cost.verify_parse.percent_of_limit}%.
        </p>
      </Section>

      <Section id="costs" title="Cost of each operation" command="node eval/costs.ts testnet">
        <Table label="Cost of each operation" head={['Operation', 'Share of the limit', 'Fee', 'Transaction']} rows={Object.entries(costs.operations).map(([k, v]) => [
          OPERATIONS[k] ?? k, `${v.percent_of_limit}%`, `${v.fee_xlm.toFixed(4)} XLM`, <Tx key="t" hash={v.tx} />])} />
      </Section>

      <Section id="passkey" title="Two visitors with passkeys and no money for fees" command="node eval/passkey_check.ts testnet">
        <p className="mt-4 max-w-[64ch] text-lg">Neither account ever held XLM. {passkey.relayer} paid every fee. The passkey devices were {passkey.device}.</p>
        <Table label="Passkey run" head={['Step', 'Seconds', 'Transaction']} rows={passkey.steps.map((s) => [s.step, s.seconds.toFixed(1), <Tx key="t" hash={s.hash} />])} />
      </Section>

      <Section id="agent" title="An agent that pays for its own checks" command="node eval/x402_check.ts">
        <p className="mt-4 max-w-[64ch] text-lg">
          An underwriting program works through {x402.applications.length} applications. Each register check costs {x402.price_usdc} USDC, paid over x402 without an account.
          The ledger confirmed {x402.confirmed_on_ledger} of {x402.payments} payments, half of them within {x402.seconds.p50} seconds. It stopped when its budget was used up.
          The decisions follow fixed rules, not a language model.
        </p>
        <Table label="Decisions of the underwriting program" head={['Application', 'Decision', 'Reason', 'Payment']} rows={x402.applications.map((a) => [
          a.name, a.accepted ? 'Accept' : 'Decline', a.reason, a.payment ? <Tx key="t" hash={a.payment} /> : 'None needed'])} />
      </Section>

      <Section id="withdrawal" title="From USDC to an anchor" command="node eval/withdraw_check.ts">
        <p className="mt-4 max-w-[64ch] text-lg">A passkey account signed in with {withdrawal.sign_in} and withdrew {withdrawal.amount_usdc} USDC with {withdrawal.transfer}. Status: {withdrawal.status}. {withdrawal.label}. <Tx hash={withdrawal.payment} /></p>
      </Section>

      <Section id="real-data" title="Real invoices" command="pnpm test:keys">
        <p className="mt-4 max-w-[64ch] text-lg">
          The contract&rsquo;s parser read {count(accessKeys.keys_checked)} access keys from Brazil&rsquo;s open government data for January 2024.
          {' '}{count(accessKeys.damaged_on_purpose)} were damaged on purpose. Wrong answers: {accessKeys.mismatches}.
          Those invoices come from {count(jan.issuers)} companies. Tax numbers are pseudonymised before they enter the repository.
        </p>
      </Section>

      <Section id="index" title="The explorer matches the chain" command="node eval/indexer_check.ts local 500">
        <p className="mt-4 max-w-[64ch] text-lg">
          After {count(indexer.operations)} random operations on a local network, {count(indexer.invoices_compared)} invoices were compared field by field with the contract. Differences: {indexer.differences}.
        </p>
      </Section>

      <Section id="mock" title="What is simulated">
        <ul className="sheet rows mt-6">
          {[
            ['Tax number links', 'On testnet a demo key approves the link between an account and a tax number. It only accepts numbers that cannot exist. A real register needs a verification provider here.'],
            ['Invoices made on this site', 'They are synthetic and signed with a TEST key. The contract marks every such record.'],
            ['Rupee exchange rate', 'A fixed rate from a MOCK oracle, because the testnet oracle has no rupee price. Real and euro rates are live.'],
            ['The demo seller', 'Offers invoices on the financier page so that you can try it alone.'],
            ['Bank withdrawals', 'They go to a public test anchor. No bank is contacted.'],
            ['Money', 'USDC here is Circle’s testnet token and has no value.'],
          ].map(([name, text]) => <li key={name} className="grid gap-x-8 px-5 py-4 md:grid-cols-[16rem_1fr]"><h3>{name}</h3><p className="max-w-[64ch]">{text}</p></li>)}
        </ul>
      </Section>

      <Section id="limits" title="What it cannot do">
        <ul className="mt-6 grid max-w-[68ch] list-disc gap-3 pl-5 text-lg">
          <li>A signed QR code stays valid after the invoice is cancelled with the tax office. The contract cannot see that, so it waits 24 hours, the time in which India allows a cancellation.</li>
          <li>It stops a second sale only among financiers who check this register.</li>
          <li>It cannot tell whether goods were delivered. Two companies that collude can still obtain a signed invoice.</li>
          <li>Checking a signature on-chain publishes the invoice&rsquo;s contents. Use test invoices here.</li>
        </ul>
      </Section>
    </>
  );
}
