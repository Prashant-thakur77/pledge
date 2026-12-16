import { readFileSync } from 'node:fs';
import Link from 'next/link';
import { Replay } from '@/components/replay';
import { Tamper } from '@/components/tamper';
import { count } from '@/lib/format';
import { accessKeys, costs, indexer, rs256 } from '@/lib/results';

const LADDER = [
  { level: 3, name: 'Government signed', proof: 'The contract checks the tax authority’s RSA signature over seller, buyer, date and amount.', where: 'India e-invoice' },
  { level: 2, name: 'Valid document number', proof: 'The contract checks the access key’s structure and check digit, and that its issuer is this seller. The amount is the seller’s word.', where: 'Brazil NF-e' },
  { level: 1, name: 'Buyer confirmed', proof: 'The buyer signs for the debt with their own account.', where: 'Any country' },
  { level: 0, name: 'Unverified', proof: 'Only the seller’s word. Every such invoice counts towards the seller’s public total.', where: 'Last resort' },
];
const src = (href: string, text: string) => <a className="link" href={href}>{text}</a>;

export default function Home() {
  const sample = readFileSync(`${process.cwd()}/../../fixtures/in/nic_published_sample.jwt`, 'utf8').trim();
  const { register_india, pledge } = costs.operations;
  return (
    <>
      <div className="wrap grid items-start gap-x-14 gap-y-10 pt-12 pb-20 lg:grid-cols-[1fr_1.1fr] lg:pt-20">
        <div className="lg:sticky lg:top-32">
          <h1>One invoice. One financier.</h1>
          <p className="mt-6 max-w-[40ch] text-xl leading-snug">
            PLEDGE is a shared invoice register on Stellar. Its contract checks the government&rsquo;s signature, then lets one
            financier take the invoice and pay for it in the same transaction.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link className="btn" href="/factor">Finance a test invoice</Link>
            <Link className="btn btn-line" href="/seller">Register one</Link>
          </div>
        </div>
        <div>
          <Tamper sample={sample} />
          <p className="mt-3 max-w-[60ch] text-[0.95rem] text-ink-2">India&rsquo;s National Informatics Centre publishes this sample. Click any character to change it.</p>
        </div>
      </div>

      <section className="on-night bg-night py-20 text-white">
        <div className="wrap grid gap-10 lg:grid-cols-[1fr_1.2fr]">
          <h2 className="max-w-[14ch]">The same invoice, sold at two prices</h2>
          <div className="grid gap-5 text-lg leading-relaxed text-white/90">
            <p>First Brands filed for bankruptcy on 28 September 2025 with about <strong className="text-white">$2.3 billion</strong> in {src('https://www.willkie.com/publications/2026/01/first-brands-how-to-avoid-being-two-timed-by-your-collateral', 'factoring liabilities')}.</p>
            <p>US prosecutors describe an invoice for <strong className="text-white">$8,976.24</strong>. It was sold to one factor as $17,826.26 and three days later to another as {src('https://www.truckpartsandservice.com/business/finance/article/15820570/prosecutors-reveal-details-of-multibillion-dollar-fraud-at-first-brands', '$463,734.92')}. These are allegations.</p>
            <p>A factor who is handed an invoice has no shared place to ask two questions: is it real, and has someone already bought it?</p>
          </div>
        </div>
      </section>

      <section className="wrap pt-20" aria-labelledby="replay">
        <h2 id="replay" className="max-w-[20ch]">Try to sell it twice here</h2>
        <p className="mt-4 mb-8 max-w-[62ch] text-lg text-ink-2">The test contract answers each step while you watch.</p>
        <Replay />
      </section>

      <section className="wrap pt-24" aria-labelledby="ladder">
        <h2 id="ladder" className="max-w-[22ch]">Not every country signs its invoices</h2>
        <p className="mt-4 max-w-[62ch] text-lg text-ink-2">Each record shows how much the contract could prove. A financier sets the lowest level it will accept.</p>
        <ol className="sheet rows mt-8">
          {LADDER.map((l) => (
            <li key={l.level} className="grid gap-x-8 gap-y-1 px-5 py-5 md:grid-cols-[3rem_14rem_1fr_9rem] md:items-baseline">
              <span className="text-2xl font-bold [font-stretch:118%]">L{l.level}</span>
              <h3>{l.name}</h3>
              <p className="max-w-[58ch]">{l.proof}</p>
              <span className="text-ink-2">{l.where}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="wrap grid gap-12 pt-24 lg:grid-cols-2" aria-labelledby="call">
        <div>
          <h2 id="call" className="max-w-[16ch]">Add it to your own financing contract</h2>
          <p className="mt-4 max-w-[52ch] text-lg text-ink-2">
            PLEDGE holds no funds and has no token. Your contract keeps its own money and terms. It calls <code className="mono">lock</code> before
            it pays, and the whole transaction fails if the invoice is taken.
          </p>
          <p className="mt-4"><a className="link" href="https://github.com/Prashant-thakur77/pledge/blob/main/docs/integrate.md">Integration guide</a></p>
          <p className="mt-2"><Link className="link" href="/evidence#pool">See an example pool refused on testnet</Link></p>
        </div>
        <pre tabIndex={0} className="on-night overflow-x-auto bg-night p-6 font-mono text-[0.78rem] leading-[1.9] text-white"><code>{`let registry = pledge::Client::new(&env, &registry_id);

// Fails if the invoice is already financed,
// inflated, disputed or below your level.
registry.lock(
    &env.current_contract_address(),
    &invoice, &financier,
    &advance, &usdc,
    &Level::GovSigned,
);

token.transfer(&financier, &seller_on_record, &advance);`}</code></pre>
      </section>

      <section className="wrap pt-24" aria-labelledby="measured">
        <h2 id="measured">Measured</h2>
        <dl className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
          {[
            [`${rs256.networks.testnet.cost.verify.percent_of_limit}%`, 'of a transaction’s instruction limit to check one RSA-2048 signature on testnet'],
            [`${register_india.fee_xlm.toFixed(3)} XLM`, `to register a signed invoice, and ${pledge.fee_xlm.toFixed(3)} XLM to finance one`],
            [count(accessKeys.keys_checked), `real Brazilian access keys run through the parser, with ${accessKeys.mismatches} wrong answers`],
            [count(indexer.operations), `random operations, after which the explorer’s index had ${indexer.differences} differences from the chain`],
          ].map(([value, label]) => (
            <div key={label} className="border-t-[3px] border-ink pt-3">
              <dt className="sr-only">{label}</dt>
              <dd><span className="figure block text-3xl font-bold [font-stretch:110%]">{value}</span><span className="mt-1 block text-ink-2">{label}</span></dd>
            </div>
          ))}
        </dl>
        <p className="mt-8"><Link className="link" href="/evidence">All measurements and how to repeat them</Link></p>
      </section>

      <section className="wrap pt-24" aria-labelledby="rules">
        <h2 id="rules" className="max-w-[24ch]">Regulators are already asking for this register</h2>
        <div className="mt-8 grid gap-10 text-lg md:grid-cols-2">
          <div>
            <h3>India</h3>
            <p className="mt-2 max-w-[48ch]">Since June 2026, platforms that auction trade receivables must file each assignment with a {src('https://www.corplawupdates.in/updates/rbi-master-direction-trade-receivables-discounting-system-treds-2026', 'central registry')}.</p>
          </div>
          <div>
            <h3>Brazil</h3>
            <p className="mt-2 max-w-[48ch]">Registered electronic invoices become mandatory for credit {src('https://www.infomoney.com.br/business/duplicata-escritural-promete-destravar-r-11-trilhoes-em-credito-empresarial/', 'in phases from mid-2027')}, starting with large companies.</p>
          </div>
        </div>
        <p className="mt-8 max-w-[62ch] text-lg text-ink-2">Each of those registers covers one country and its licensed platforms. A contract on Stellar can ask this one from anywhere.</p>
      </section>
    </>
  );
}
