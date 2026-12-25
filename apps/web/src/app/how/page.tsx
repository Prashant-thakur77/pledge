import type { Metadata } from 'next';
import Link from 'next/link';
import { Reveal, SectionHead } from '@/components/reveal';
import { StoryHead } from '@/components/story';
import { LADDER } from '@/lib/story';

export const metadata: Metadata = {
  title: 'How it works',
  description: 'The life of one invoice in the register: registered, offered, taken once, paid.',
};

const LIFE = [
  {
    name: 'Register',
    fn: 'register',
    who: 'Seller',
    does: 'The contract checks the evidence: the tax authority’s RSA signature on an Indian e-invoice, the check digit and issuer of a Brazilian access key, or the buyer’s own confirmation. The key comes from the document number, so the same document always lands on the same line.',
    refuses: 'A signature that does not match, or a document that is already in the register.',
  },
  {
    name: 'Offer',
    fn: 'ask',
    who: 'Seller',
    does: 'The seller names who may finance it, a person or a contract, and the smallest advance they accept. Without this offer nobody can mark the invoice as financed.',
    refuses: 'An offer from anyone but the seller on record.',
  },
  {
    name: 'Take',
    fn: 'pledge · lock',
    who: 'Financier, or the financier’s contract',
    does: 'The invoice must be free, at or above the level the financier asks for, and the advance within the offer and the signed amount. The advance goes to the seller in the same transaction.',
    refuses: 'A second financier, an advance above the signed amount, a weaker level than asked for.',
  },
  {
    name: 'Pay',
    fn: 'pay',
    who: 'Buyer',
    does: 'USDC or EURC goes to whoever owns the invoice now. Part payments are counted; the last one closes it.',
    refuses: 'A payment on an invoice that is disputed or owes nothing. More than what is owed is never taken.',
  },
  {
    name: 'Closed',
    fn: 'record',
    who: 'Anyone',
    does: 'The line stays in the register. Its key can never be registered or financed again, so a paid invoice cannot come back as new.',
    refuses: 'Every later attempt to finance it.',
  },
];

const PATHS = [
  [
    'transfer_pledge',
    'Hand it on',
    'The financier passes the position, and every later payment, to another financier.',
  ],
  [
    'release',
    'Settled elsewhere',
    'The owner closes an invoice the buyer paid outside the register. It can never be financed again.',
  ],
  ['cancel', 'Withdraw it', 'The seller withdraws an invoice nobody has financed. Its key stays used.'],
  [
    'dispute · resolve',
    'The buyer contests it',
    'Financing and payment stop until the arbiter decides. An upheld dispute cancels the invoice.',
  ],
  [
    'lapse',
    'Nobody decides',
    'Anyone can end a dispute the arbiter has left for 30 days. The invoice goes back to where it was.',
  ],
  ['bump', 'Keep it live', 'Anyone can pay to keep a record on the ledger for another 120 days.'],
  [
    'passport.observe',
    'It goes on the record',
    'Anyone shows the payment passport a financed invoice. If the invoice has proof behind it, the passport counts it for the buyer and the seller: paid by its due date, paid late, overdue or disputed.',
  ],
  [
    'cover.claim',
    'The buyer is late',
    'If the financier bought cover, the cover pool pays and takes the invoice over with transfer_pledge, so a late payment goes to the pool.',
  ],
] as const;

export default function How() {
  return (
    <>
      <StoryHead tag="How it works" title="The life of one record" seal="/how" ink="text-teal-ink">
        <p>
          An invoice enters the register once, is taken by at most one financier, and leaves when the buyer pays. Each
          step is one function of a contract on Stellar testnet.
        </p>
      </StoryHead>

      <Reveal as="section" className="wrap" aria-labelledby="life">
        <SectionHead tag="Five steps" id="life">
          From a signed document to money
        </SectionHead>
        <ol className="mt-10 border-t-2 border-ink">
          {LIFE.map((s, i) => (
            <li
              key={s.name}
              className="rise grid gap-x-10 gap-y-3 border-b border-rule py-8 md:grid-cols-[5rem_14rem_1fr]"
            >
              <span className="figure text-[2.6rem] leading-none font-semibold [font-stretch:112%]">{i + 1}</span>
              <div>
                <h3 className="text-[1.5rem]!">{s.name}</h3>
                <p className="mono mt-2 block text-ink-2">{s.fn}</p>
                <p className="mt-1 text-[0.95rem] text-ink-2">{s.who}</p>
              </div>
              <div className="grid gap-3">
                <p className="max-w-[62ch]">{s.does}</p>
                <p className="max-w-[62ch] text-[0.95rem]">
                  <span className="font-semibold text-red">Refused:</span> {s.refuses}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="paths">
        <SectionHead tag="Other paths" id="paths" className="max-w-[16ch]">
          When things do not go to plan
        </SectionHead>
        <dl className="mt-10 grid gap-x-12 gap-y-8 md:grid-cols-2 lg:grid-cols-3">
          {PATHS.map(([fn, name, what]) => (
            <div key={fn} className="rise border-t border-ink pt-4">
              <dt>
                <span className="block text-[1.15rem] font-semibold">{name}</span>
                <span className="mono text-ink-2">{fn}</span>
              </dt>
              <dd className="mt-2 text-ink-2">{what}</dd>
            </div>
          ))}
        </dl>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="levels">
        <SectionHead tag="Levels of proof" id="levels" className="max-w-[18ch]">
          How much the contract could prove
        </SectionHead>
        <ol className="mt-10 border-t-2 border-ink">
          {LADDER.map((l) => (
            <li
              key={l.level}
              className="rise grid gap-x-10 gap-y-1 border-b border-rule py-6 md:grid-cols-[4rem_15rem_1fr_9rem] md:items-baseline"
            >
              <span className="figure text-3xl font-semibold [font-stretch:115%]">L{l.level}</span>
              <h3>{l.name}</h3>
              <p className="max-w-[58ch]">{l.proof}</p>
              <span className="text-[0.95rem] text-ink-2">{l.where}</span>
            </li>
          ))}
        </ol>
      </Reveal>

      <Reveal as="section" className="wrap grid gap-12 pt-28 lg:grid-cols-[0.9fr_1.1fr]" aria-labelledby="key">
        <div>
          <SectionHead tag="One document, one key" id="key" className="max-w-[14ch]">
            Why a copy cannot slip in
          </SectionHead>
          <p className="lead mt-5 max-w-[44ch] text-ink-2">
            The key is a hash of the document&rsquo;s own number, not something the seller chooses. A second
            registration of the same document lands on the line that is already there.
          </p>
        </div>
        <div className="sheet rows self-start">
          {[
            ['Indian e-invoice', 'SHA-256( "IN:" + IRN in lower case )'],
            ['Brazilian NF-e', 'SHA-256( "BR:" + the 44-digit access key )'],
            ['Debt confirmed by the buyer', 'returned by ack'],
          ].map(([doc, key]) => (
            <div key={doc} className="grid gap-1 px-5 py-4 md:grid-cols-[13rem_1fr]">
              <span className="font-semibold">{doc}</span>
              <span className="mono break-all">{key}</span>
            </div>
          ))}
        </div>
      </Reveal>

      <Reveal as="section" className="wrap pt-28" aria-labelledby="try">
        <SectionHead tag="Try it" id="try" className="max-w-[16ch]">
          One invoice, start to finish
        </SectionHead>
        <p className="lead mt-5 max-w-[52ch] text-ink-2">
          On one page you play the seller, two financiers and the buyer. It takes about a minute and needs no wallet.
        </p>
        <p className="mt-7">
          <Link className="btn" href="/try">
            Try it
          </Link>
        </p>
        <p className="mt-8 max-w-[60ch] text-ink-2">
          To play one part at length, with a passkey or your own wallet, open the{' '}
          <Link className="link" href="/seller">
            seller
          </Link>
          ,{' '}
          <Link className="link" href="/factor">
            financier
          </Link>{' '}
          or{' '}
          <Link className="link" href="/buyer">
            buyer
          </Link>{' '}
          desk.
        </p>
      </Reveal>
    </>
  );
}
