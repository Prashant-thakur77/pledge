import { readFileSync } from 'node:fs';
import Link from 'next/link';
import { Counterfoil } from '@/components/counterfoil';
import { Reveal, SectionHead } from '@/components/reveal';
import { Replay } from '@/components/replay';
import { Seal } from '@/components/seal';
import { Tamper } from '@/components/tamper';
import { Struck } from '@/components/ui';
import { count } from '@/lib/format';
import { LADDER } from '@/lib/story';
import { costs, fraud, privateRegister, replay } from '@/lib/results';

const src = (href: string, text: string) => (
  <a className="link" href={href}>
    {text}
  </a>
);

export default function Home() {
  const sample = readFileSync(`${process.cwd()}/../../fixtures/in/nic_published_sample.jwt`, 'utf8').trim();
  const { register_india, pledge } = costs.operations;
  const feb = fraud.months['202402'];
  const caught = (kind: keyof typeof feb.systems.pledge_signed.by_kind) =>
    `${Number(feb.systems.pledge_signed.by_kind[kind].percent.toFixed(1))}%`;
  const step = (outcome: string) => replay.steps.find((s) => s.outcome === outcome);
  /** What the contract answered in the recorded run of a private invoice, linked to its transaction. */
  const refusal = (name: string) => (
    <a
      className="link font-medium text-red"
      href={privateRegister.steps.find((s) => s.outcome === `REFUSED: ${name}`)?.link}
      target="_blank"
      rel="noreferrer"
    >
      Refused
    </a>
  );
  const usdc = (outcome: string) => step(outcome)?.step.match(/([\d.]+) USDC/)?.[1];
  return (
    <>
      <div className="wrap grid items-start gap-x-16 gap-y-12 overflow-x-clip pt-12 pb-20 lg:grid-cols-[1fr_1.05fr] lg:pt-20">
        <div>
          <p className="tag">Invoice register &middot; Stellar testnet</p>
          <h1 className="display mt-5">One invoice. One financier.</h1>
          <p className="lead mt-7 max-w-[40ch]">
            Two lenders can pay for the same invoice when neither sees what the other bought. PLEDGE is one register for
            both: the first takes the invoice, and the second is refused before its money moves. Made first for lenders
            abroad who finance exporters in India, where the tax authority signs the invoice.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-3">
            <Link className="btn" href="/twice">
              Cheat two lenders yourself
            </Link>
            <Link className="btn btn-line" href="/check">
              Check a pile of invoices
            </Link>
          </div>
          <p className="mt-4">
            <a
              className="link inline-flex min-h-11 items-center"
              href="https://youtu.be/cHXeju0BGuc"
              target="_blank"
              rel="noreferrer"
            >
              Watch the film, five minutes
            </a>
          </p>
        </div>
        <Counterfoil
          id={replay.invoice}
          face={`${usdc('PAID')} USDC`}
          advance={`${usdc('PLEDGED')} USDC`}
          pledged={step('PLEDGED')?.link}
          refused={step('AlreadyPledged')?.link}
        />
      </div>

      <section className="on-khata bg-khata py-24 text-khata-ink" aria-labelledby="problem">
        <div className="wrap grid gap-12 lg:grid-cols-[1fr_1.15fr]">
          <div>
            <p className="tag">The problem</p>
            <h2 id="problem" className="mt-5 max-w-[13ch]">
              Sold twice before anyone hears
            </h2>
          </div>
          <div className="grid content-start gap-5 text-lg leading-relaxed">
            <p>
              A lender who is handed an invoice has two questions, and can answer neither alone: is it real, and has
              someone already bought it?
            </p>
            <p>
              In India every factor must file what it buys in a central registry, after the sale. A committee of the
              country&rsquo;s central bank found in 2019 that this took{' '}
              {src('https://rbi.org.in/Scripts/PublicationReportDetails.aspx?ID=924', 'about 30 days')}, and that one
              invoice could be financed twice in that time. Since 2022 the licensed platforms have{' '}
              {src('https://rbi.org.in/Scripts/NotificationUser.aspx?Id=12223&Mode=0', 'ten days')}. Private services
              compare invoices too, for the lenders who sign up to them, and one is offered to banks worldwide.
            </p>
            <p>
              PLEDGE answers before the money moves. In USDC, taking the invoice and paying the seller are one
              transaction. A lender who pays by bank takes the invoice first, and pays after that. The tax
              authority&rsquo;s signature fixes the amount.
            </p>
            <p className="flex flex-wrap gap-x-8 gap-y-2">
              <Link className="link font-semibold" href="/market">
                Who needs this, in the regulator&rsquo;s numbers
              </Link>
              <Link className="link font-semibold" href="/fraud">
                What it catches, and what it does not
              </Link>
            </p>
          </div>
        </div>
      </section>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="replay">
        <SectionHead tag="Live replay" id="replay">
          One invoice, offered three times
        </SectionHead>
        <p className="lead mt-5 mb-10 max-w-[52ch] text-ink-2">
          The test contract answers each step while you watch. The last two use an invoice that Financier A already
          holds.
        </p>
        <Replay />
      </Reveal>

      <Reveal
        as="section"
        className="wrap grid gap-x-16 gap-y-10 pt-28 lg:grid-cols-[0.8fr_1.2fr]"
        aria-labelledby="tamper-head"
      >
        <div>
          <SectionHead tag="Signature" id="tamper-head" className="max-w-[12ch]">
            Change one character
          </SectionHead>
          <p className="lead mt-5 max-w-[36ch] text-ink-2">
            India&rsquo;s National Informatics Centre publishes this sample, signed with the key it really used. Change
            any character and the contract refuses it, and its seal is no longer the same.
          </p>
          <div className="mt-8 flex items-center gap-5">
            <Seal id={sample} size={112} engrave label="The seal drawn from the unchanged sample" />
            <p className="max-w-[22ch] text-[0.95rem] text-ink-2">
              The seal of the unchanged sample, drawn from every character.
            </p>
          </div>
        </div>
        <Tamper sample={sample} />
      </Reveal>

      <Reveal
        as="section"
        className="wrap grid items-start gap-x-16 gap-y-10 pt-28 lg:grid-cols-2"
        aria-labelledby="private"
      >
        <div>
          <SectionHead tag="Privacy" id="private" className="max-w-[14ch]">
            A public register, without your customers
          </SectionHead>
          <p className="lead mt-5 max-w-[44ch] text-ink-2">
            A seller may not want its customers on a public ledger. So its browser can prove that the government signed
            the invoice, and send the proof in place of the invoice. The contract checks the proof itself, and still
            refuses the second sale.
          </p>
          <p className="mt-6">
            <Link className="link" href="/hide">
              Hide a customer, then search the ledger for it
            </Link>
          </p>
        </div>
        <div className="sheet">
          <p className="tag px-5 pt-5">What the ledger shows</p>
          <dl className="rows mt-3">
            {(
              [
                ['Customer', <Struck key="c" />],
                ['Invoice number', <Struck key="n" />],
                ['Amount and time of signing', 'Public'],
                ['Registered again with its QR code', refusal('AlreadyRegistered')],
                ['Financed a second time', refusal('AlreadyPledged')],
              ] as const
            ).map(([what, answer]) => (
              <div
                key={what}
                className="grid grid-cols-[1fr_8.5rem] items-baseline gap-x-4 px-5 py-3.5 sm:grid-cols-[1fr_11rem]"
              >
                <dt>{what}</dt>
                <dd>{answer}</dd>
              </div>
            ))}
          </dl>
        </div>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="ladder">
        <SectionHead tag="Levels of proof" id="ladder" className="max-w-[18ch]">
          Not every country signs its invoices
        </SectionHead>
        <p className="lead mt-5 max-w-[52ch] text-ink-2">
          Each record shows how much the contract could prove. A financier sets the lowest level it will accept.
        </p>
        <ol className="mt-10 border-t-2 border-ink">
          {LADDER.map((l) => (
            <li
              key={l.level}
              className="rise grid gap-x-10 gap-y-1 border-b border-rule py-6 md:grid-cols-[4rem_15rem_1fr_9rem] md:items-baseline"
            >
              <span className="figure text-3xl font-semibold [font-stretch:115%]">L{l.level}</span>
              <h3>{l.name}</h3>
              <p className="max-w-[58ch]">{l.proof}</p>
              <span className="tag normal-case! tracking-normal! before:content-none! after:content-none!">
                {l.where}
              </span>
            </li>
          ))}
        </ol>
      </Reveal>

      <Reveal as="section" className="wrap grid gap-12 pt-28 lg:grid-cols-2" aria-labelledby="call">
        <div>
          <SectionHead tag="Build on it" id="call" className="max-w-[14ch]">
            Add it to your own financing contract
          </SectionHead>
          <p className="lead mt-5 max-w-[44ch] text-ink-2">
            PLEDGE holds no funds and has no token. Your contract keeps its own money and terms. It calls{' '}
            <code className="mono">lock</code> before it pays, and the whole transaction fails if the invoice is taken.
          </p>
          <p className="mt-6">
            <Link className="link" href="/build">
              Build with it
            </Link>
          </p>
          <p className="mt-2">
            <Link className="link" href="/twice">
              See two lending apps with the call, and without it
            </Link>
          </p>
        </div>
        <pre
          tabIndex={0}
          className="on-night self-start overflow-x-auto bg-night p-6 font-mono text-[0.78rem] leading-[1.9] text-paper"
        >
          <code>{CODE}</code>
        </pre>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="measured">
        <SectionHead tag="Measured" id="measured" className="max-w-[22ch]">
          Tested on {count(feb.honest)} real sales
        </SectionHead>
        <p className="lead mt-5 max-w-[56ch] text-ink-2">
          Brazil publishes the invoices its government receives. We rewrote a month of them as Indian invoices, signed
          them with our TEST key, added {count(fraud.frauds_per_kind)} frauds of each kind, and counted what the
          contract let through.
        </p>
        <dl className="mt-10 grid gap-x-10 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
          {[
            [caught('sold_twice'), 'of invoices sold a second time were refused'],
            [
              caught('raised_before_sale'),
              'of invoices with the amount raised before the first sale were refused, when the document is signed',
            ],
            [count(feb.systems.pledge_signed.false_blocks), 'honest requests were stopped'],
            [caught('reissued'), 'of second genuine invoices for one sale were caught. A register cannot see those'],
          ].map(([value, label]) => (
            <div key={label} className="rise border-t-2 border-ink pt-4">
              <dt className="sr-only">{label}</dt>
              <dd>
                <span className="figure block text-[2.4rem] leading-none font-semibold [font-stretch:112%]">
                  {value}
                </span>
                <span className="mt-3 block text-ink-2">{label}</span>
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-10 max-w-[64ch] text-ink-2">
          On testnet, registering a signed invoice costs {register_india.fee_xlm.toFixed(3)} XLM and financing it costs{' '}
          {pledge.fee_xlm.toFixed(3)} XLM.{' '}
          <Link className="link text-ink" href="/fraud">
            Every kind of fraud, with its result
          </Link>
          , and{' '}
          <Link className="link text-ink" href="/evidence">
            all measurements
          </Link>
          .
        </p>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="rules">
        <SectionHead tag="Regulators" id="rules" className="max-w-[20ch]">
          Regulators are starting to require registers
        </SectionHead>
        <div className="mt-10 grid gap-10 text-lg md:grid-cols-2">
          <div className="rise">
            <h3>India</h3>
            <p className="mt-2 max-w-[48ch]">
              Since January 2022 the platforms that auction trade receivables file each sale in a central registry,{' '}
              {src('https://rbi.org.in/Scripts/NotificationUser.aspx?Id=12223&Mode=0', 'within ten days')}.{' '}
              {src(
                'https://prsindia.org/files/bills_acts/bills_parliament/2020/The%20Factoring%20Regulation%20%28Amendment%29%20Act,%202021.pdf',
                'Every factor',
              )}{' '}
              has to register what it buys, and{' '}
              {src('https://www.advocatekhoj.com/library/bareacts/factoring2011/20.php', 'anyone may search it')} for a
              fee.
            </p>
          </div>
          <div className="rise">
            <h3>Brazil</h3>
            <p className="mt-2 max-w-[48ch]">
              Registered electronic invoices become mandatory for credit{' '}
              {src(
                'https://www.infomoney.com.br/business/duplicata-escritural-promete-destravar-r-11-trilhoes-em-credito-empresarial/',
                'in phases from mid-2027',
              )}
              , starting with large companies.
            </p>
          </div>
        </div>
        <p className="lead mt-10 max-w-[60ch] text-ink-2">
          India&rsquo;s registry is written after the sale. This one is written before the money moves, and a lender
          abroad can use it. The signature check works for the first lender that does, before any other joins.{' '}
          <Link className="link text-ink" href="/market">
            Who needs this, and why they would join first
          </Link>
          . If you finance invoices,{' '}
          <a className="link text-ink" href="#your-own">
            check an Indian e-invoice of your own
          </a>{' '}
          above or{' '}
          <Link className="link text-ink" href="/check">
            a whole pile at once
          </Link>
          , and{' '}
          <a
            className="link text-ink"
            href="https://github.com/Prashant-thakur77/pledge/issues/new?template=i-finance-invoices.yml"
          >
            tell us how you check one today
          </a>
          .
        </p>
      </Reveal>

      <nav aria-label="Read on" className="wrap mt-28 grid border-t-2 border-ink md:grid-cols-2 xl:grid-cols-4">
        {NEXT.map(([href, title, line, ink]) => (
          <Link
            key={href}
            href={href}
            className="group flex items-center gap-5 border-b border-rule py-7 md:px-6 md:first:pl-0 xl:border-r xl:border-b-0 xl:last:border-r-0"
          >
            <Seal id={href} size={56} className={ink} />
            <span>
              <span className="block font-display text-[1.7rem] leading-tight group-hover:underline">{title}</span>
              <span className="text-ink-2">{line}</span>
            </span>
          </Link>
        ))}
      </nav>
    </>
  );
}

const NEXT = [
  ['/how', 'How it works', 'The life of one record', 'text-teal-ink'],
  ['/fraud', 'Fraud', 'What it catches, and what it does not', 'text-khata'],
  ['/build', 'Build', 'Call it from your own contract', 'text-hundi'],
  ['/evidence', 'Evidence', 'Every transaction and measurement', 'text-taken'],
] as const;

const CODE = `let register = pledge::Client::new(&env, &register_id);
let me = env.current_contract_address();

// Fails if the invoice is taken, unknown, disputed,
// too weakly proven or worth less than the advance.
// 3 asks for a signed invoice. On testnet a TEST key
// counts as well: the guide shows how to refuse it.
register.lock(&me, &key, &owner, &advance, &usdc, &3);

token.transfer(&owner, &seller_on_record, &advance);`;
