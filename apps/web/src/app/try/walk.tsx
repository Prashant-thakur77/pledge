'use client';
// The whole life of one invoice on one page. The visitor plays every part with
// throwaway keys, so there are no accounts to open or switch between.
import { toHex } from '@pledge/sdk';
import Link from 'next/link';
import { type Step, StepList } from '@/components/steps';
import { Mock, Notice, RecordLink, RefusalProof, Verdict } from '@/components/ui';
import { amount, atMost } from '@/lib/format';
import { type Session, useSession } from '@/lib/session';
import { Slip, whoHasWhat } from './slip';
import { type Part, useTrial } from './trial';

export function Walk({ recordedRefusal }: { recordedRefusal?: string }) {
  const { session, error } = useSession();
  if (error)
    return (
      <div className="wrap">
        <Notice tone="bad">{error}</Notice>
      </div>
    );
  return <Steps session={session} recordedRefusal={recordedRefusal} />;
}

/** The page shows its steps before the network answers. Only the first button waits for the session. */
function Steps({ session, recordedRefusal }: { session?: Session; recordedRefusal?: string }) {
  const { steps, paper, record, receipt, balances, refusal, register, finance, again, pay, restart } =
    useTrial(session);

  const PARTS: Step<Part>[] = [
    {
      part: 'register',
      who: 'Seller',
      title: 'Register an invoice',
      about: (
        <>
          You get a made-up invoice signed with a <Mock>TEST key</Mock>. The contract checks the signature and reads the
          amount itself. This takes about half a minute; each later step takes some seconds.
        </>
      ),
      button: 'Make and register an invoice',
      busy: 'Registering…',
      run: register,
    },
    {
      part: 'finance',
      who: 'Financier A',
      title: 'Pay the seller early',
      about: 'Locking the invoice and paying the advance are one transaction. Either both happen or neither does.',
      button: 'Finance it as Financier A',
      busy: 'Financing…',
      run: finance,
    },
    {
      part: 'again',
      who: 'Financier B',
      title: 'Buy the same invoice',
      about:
        'The seller shows the same document to someone else. Without a shared register, this is where the money is lost.',
      button: 'Finance it again as Financier B',
      busy: 'Asking the contract…',
      run: again,
      result: refusal && (
        <div className="stamp mt-4" role="status">
          <Verdict ok={false}>Refused</Verdict>
          <p className="mt-2 max-w-[56ch] text-lg font-medium text-red">{refusal.message}</p>
          <p className="mt-1 max-w-[56ch] text-[0.95rem] text-ink-2">
            <RefusalProof of={refusal} recorded={recordedRefusal} />
          </p>
        </div>
      ),
    },
    {
      part: 'pay',
      who: 'Buyer',
      title: 'Pay the invoice',
      about: 'The buyer does not need to know who bought it. The contract sends the payment to the owner on record.',
      button: 'Pay it as the buyer',
      busy: 'Paying…',
      run: pay,
    },
  ];
  const now = steps.next(PARTS);

  return (
    <div className="wrap grid items-start gap-10 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <div>
        <StepList steps={PARTS} of={steps} ready={!!session} restart={restart} />
        {/* On a phone the record is far below the buttons, so what changed is kept in sight. */}
        {record && now && (
          <div
            className="sticky bottom-0 z-20 -mx-5 grid grid-cols-3 gap-x-3 border-t border-ink bg-sheet px-5 py-3 text-[0.85rem] lg:hidden"
            aria-hidden="true"
          >
            {whoHasWhat(balances).map(([who, has]) => (
              <p key={who}>
                <span className="block text-ink-2">{who}</span>
                <span className="figure font-semibold">{has}</span>
              </p>
            ))}
          </div>
        )}
        {!now && (
          <section
            className="mt-8 scroll-mt-28 scroll-mb-6 border-l-4 border-ok bg-ok-wash px-5 py-5"
            aria-labelledby="after"
          >
            <h2 id="after" tabIndex={-1} className="font-sans! text-[1.25rem]! leading-snug! font-semibold!">
              That was the whole register
            </h2>
            <p className="mt-2 max-w-[60ch]">
              {steps.transactions} transactions and one refusal in {Math.round(steps.seconds)} seconds. Financier A paid{' '}
              {atMost(receipt!.advance)} USDC and got {amount(receipt!.owed)} USDC back. Financier B lost nothing.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <RecordLink id={toHex(new Uint8Array(record!.key))} />
              <Link className="btn btn-line" href="/build">
                Add the check to your contract
              </Link>
              <button type="button" className="btn btn-line" onClick={restart}>
                Start again
              </button>
            </div>
          </section>
        )}
        <p className="mt-6 max-w-[64ch] text-[0.95rem] text-ink-2">
          What if the financiers have no shared register?{' '}
          <Link className="link" href="/twice">
            Sell one invoice to two lending apps
          </Link>
          , first without it and then with it.
        </p>
        <p className="mt-3 max-w-[64ch] text-[0.95rem] text-ink-2">
          Do you finance invoices?{' '}
          <Link className="link" href="/#your-own">
            Check a real Indian e-invoice of your own
          </Link>{' '}
          or{' '}
          <Link className="link" href="/check">
            a whole pile
          </Link>
          , and{' '}
          <a
            className="link"
            href="https://github.com/Prashant-thakur77/pledge/issues/new?template=i-finance-invoices.yml"
          >
            tell us how you check one today
          </a>
          . It is five questions, on a public page.
        </p>
        <p className="mt-3 max-w-[64ch] text-[0.95rem] text-ink-2">
          The accounts are keys made in this browser. To play one part at length, with a passkey or your own wallet, use
          the{' '}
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
      </div>

      <Slip paper={paper} record={record} balances={balances} />
    </div>
  );
}
