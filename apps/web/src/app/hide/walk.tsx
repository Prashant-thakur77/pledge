'use client';
// Registers an invoice without its customer, and then looks for the customer in what the ledger kept.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ShareBuyer } from '@/components/hidden-buyer';
import { type Step, StepList } from '@/components/steps';
import { Mock, Notice, RecordLink, Verdict } from '@/components/ui';
import { count } from '@/lib/format';
import { PROOF_VERSION, forms, holds } from '@/lib/private';
import { type Session, useSession } from '@/lib/session';
import { type Part, type Search, useHiding } from './hiding';
import { Slip } from './slip';

export function Walk({ megabytes, seconds }: { megabytes: string; seconds: string }) {
  const { session, error } = useSession();
  const [takesProofs, setTakesProofs] = useState<boolean>();
  useEffect(() => {
    session?.registry.version().then(
      (t) => setTakesProofs(t.result >= PROOF_VERSION),
      () => setTakesProofs(true),
    );
  }, [session]);
  if (error)
    return (
      <div className="wrap">
        <Notice tone="bad">{error} The recorded run is below.</Notice>
      </div>
    );
  return (
    <Steps
      session={takesProofs ? session : undefined}
      waits={takesProofs === false}
      megabytes={megabytes}
      seconds={seconds}
    />
  );
}

function Found({ rows, label }: { rows: Search[]; label: string }) {
  return (
    <div>
      <h3 className="text-[1rem]!">{label}</h3>
      <ul className="mt-1">
        {rows.map((r) => (
          <li key={r.what} className="grid grid-cols-[1fr_auto] items-baseline gap-x-4 border-t border-rule py-2">
            <span>
              {r.what}
              <span className="mono block text-ink-2 wrap-anywhere">{r.shown}</span>
            </span>
            <span className={r.found ? 'font-medium' : 'font-medium text-ok'}>{r.found ? 'In it' : 'Not in it'}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The page shows its steps before the network answers. Only the first button waits for the session. */
function Steps({
  session,
  waits,
  megabytes,
  seconds,
}: {
  session?: Session;
  waits: boolean;
  megabytes: string;
  seconds: string;
}) {
  const { steps, invoice, record, kept, refusal, get, prove, look, again, restart } = useHiding(session);
  const [words, setWords] = useState('');
  const startAgain = () => {
    restart();
    setWords('');
  };

  const wanted = words.trim();
  // Some values are shown shortened, or as this page writes them. Those were searched already.
  const listed = kept && [...kept.hidden, ...kept.open].find((r) => r.shown.toLowerCase() === wanted.toLowerCase());
  const isIn = listed ? listed.found : !!kept && forms(wanted).some((bytes) => holds(kept.bytes, bytes));
  const leaks = kept?.hidden.filter((r) => r.found).length;
  const PARTS: Step<Part>[] = [
    {
      part: 'paper',
      who: 'Seller',
      title: 'Get a signed invoice',
      about: (
        <>
          It is made up, and signed with a <Mock>TEST key</Mock> in place of the tax authority&rsquo;s. It names your
          customer, the buyer who has to pay it.
        </>
      ),
      button: 'Get an invoice',
      busy: 'Making it ready…',
      run: get,
    },
    {
      part: 'prove',
      who: 'Seller',
      title: 'Register it without your customer',
      about:
        'Your browser proves that the invoice carries the signature, and sends the proof in place of the invoice.' +
        // Once this computer has made its own proof, its time stands below and ours only confuses.
        (record ? '' : ` The first time it downloads ${megabytes} MB; on our laptop that took ${seconds} seconds.`),
      button: 'Prove it and register the proof',
      busy: 'Proving…',
      run: prove,
      result: record && (
        <p className="mt-2 max-w-[56ch] text-[0.95rem]">
          The proof took {record.proofSeconds.toFixed(1)} seconds on this computer and has {count(record.proofBytes)}{' '}
          bytes. Your customer&rsquo;s tax number did not leave this page.
        </p>
      ),
    },
    {
      part: 'look',
      who: 'Anybody',
      title: 'Look for the customer on the ledger',
      about:
        'Now be a competitor. Stellar’s server gives anybody the whole transaction: what was sent, and everything that it changed.',
      button: 'Read the transaction and search it',
      busy: 'Reading…',
      run: look,
      result: kept && (
        <div className="mt-4 text-[0.95rem]" role="status">
          <Verdict ok={!leaks}>{leaks ? `${leaks} private values found` : 'No customer in it'}</Verdict>
          <p className="mt-1.5 max-w-[56ch] text-ink-2">
            This page searched all {count(kept.bytes.length)} bytes. It looked for the public values too, to show that
            the search finds what is there.
          </p>
          <div className="mt-4 grid gap-x-8 gap-y-6 md:grid-cols-2">
            <Found label="Stays with you" rows={kept.hidden} />
            <Found label="Public" rows={kept.open} />
          </div>
          <label className="field mt-5 max-w-md">
            <span>Search it for anything else</span>
            <input
              className="input"
              value={words}
              onChange={(e) => setWords(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              placeholder="A name, a number, a word"
            />
          </label>
          {wanted && (
            <p className="mt-2" aria-live="polite">
              <strong className="wrap-anywhere">{wanted}</strong> is{' '}
              {isIn ? (
                <span className="font-medium">in it</span>
              ) : (
                <span className="font-medium text-ok">not in it</span>
              )}
              .
            </p>
          )}
        </div>
      ),
    },
    {
      part: 'open',
      who: 'Seller',
      title: 'Now cheat: register it again, openly',
      about:
        'Hiding the customer is no use if the invoice can then be sold a second time in the open. This step shows the whole QR code to the network’s server, which none of the steps before it did.',
      button: 'Register the same invoice with its QR code',
      busy: 'Asking the contract…',
      run: again,
      result: refusal && (
        <div className="stamp mt-4" role="status">
          <Verdict ok={false}>Refused</Verdict>
          <p className="mt-2 max-w-[56ch] text-lg font-medium text-red">{refusal}</p>
          <p className="mt-1 max-w-[56ch] text-[0.95rem] text-ink-2">
            The proof gave the invoice the same key as its QR code does, so the contract knows it without knowing what
            it says.
          </p>
        </div>
      ),
    },
  ];
  const now = steps.next(PARTS);

  return (
    <div className="wrap grid items-start gap-10 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <div>
        <StepList
          steps={PARTS}
          of={steps}
          ready={!!session}
          restart={startAgain}
          waiting={waits ? 'Opens with version 3' : undefined}
        />
        {waits && (
          <div className="mt-6">
            <Notice>
              The register on this network does not take proofs yet. Version 3 of its contract does. Every change to the
              contract waits two days in public first, and this one is waiting. The run below was recorded on a register
              of its own with the same code.
            </Notice>
          </div>
        )}
        {!now && (
          <section className="mt-8 border-l-4 border-ok bg-ok-wash px-5 py-5" aria-labelledby="after">
            <h2 id="after" tabIndex={-1} className="font-sans! text-[1.25rem]! leading-snug! font-semibold!">
              One record, and no customer list
            </h2>
            <p className="mt-2 max-w-[60ch]">
              A financier who wants to buy this invoice will ask who has to pay it. You can show that one financier, and
              nobody else.
            </p>
            <div className="mt-4">
              <ShareBuyer id={record!.key} />
            </div>
            <div className="mt-5 flex flex-wrap gap-3">
              <RecordLink id={record!.key} />
              <Link className="btn btn-line" href="/seller">
                Hide one at the seller desk
              </Link>
              <button type="button" className="btn btn-line" onClick={startAgain}>
                Start again
              </button>
            </div>
          </section>
        )}
      </div>

      <Slip invoice={invoice} record={record} />
    </div>
  );
}
