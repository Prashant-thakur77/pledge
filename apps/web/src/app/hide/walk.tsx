'use client';
// Registers an invoice without its customer, and then looks for the customer in what the ledger kept.
import {
  type Evidence,
  type IndiaInvoice,
  fromBase64Url,
  fromHex,
  identifierHash,
  parseIndiaQr,
  toHex,
  utf8,
} from '@pledge/sdk';
import { CallError, type Wallet } from '@pledge/wallet';
import { Address } from '@stellar/stellar-sdk';
import Link from 'next/link';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { ShareBuyer } from '@/components/hidden-buyer';
import { Seal } from '@/components/seal';
import { type Step, StepList, useSteps } from '@/components/steps';
import { LevelChip, Mock, Notice, RecordLink, Struck, Verdict } from '@/components/ui';
import { count, moment, money, short } from '@/lib/format';
import { callRegister, earlier, inTwoMonths, linkSeller, onceMore, player, testInvoice } from '@/lib/play';
import { PROOF_VERSION, forms, holds, keepBuyer, provePrivately, readBack } from '@/lib/private';
import { type Session, useSession } from '@/lib/session';

type Part = 'paper' | 'prove' | 'look' | 'open';
interface Search {
  what: string;
  shown: string;
  found: boolean;
}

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
  const s = session!;
  const steps = useSteps<Part>();
  const { say, sent, did, step } = steps;
  const [paper, setPaper] = useState<{ document: string; invoice: IndiaInvoice }>();
  const [record, setRecord] = useState<{ key: string; hash: string; proofBytes: number; proofSeconds: number }>();
  const [kept, setKept] = useState<{ bytes: Uint8Array; hidden: Search[]; open: Search[] }>();
  const [words, setWords] = useState('');
  const [refusal, setRefusal] = useState<string>();
  const seller = useRef<Wallet>(undefined);
  /** One for each invoice: the ledger may already have the first proof when a second one is made. */
  const secret = useRef<Uint8Array>(undefined);
  const evidence = useRef<Extract<Evidence, { tag: 'IndiaProof' }>>(undefined);
  const invoice = paper?.invoice;

  const get = step('paper', async () => {
    say('paper', 'Making an invoice and signing it with the TEST key');
    const made = await testInvoice(500 + Math.random() * 400);
    secret.current = crypto.getRandomValues(new Uint8Array(32));
    setPaper({ document: made.document, invoice: parseIndiaQr(made.document) });
    did('paper', 'The invoice is signed');
    say('paper', 'Opening a throwaway account for you, the seller');
    seller.current ??= await player(s, 'seller', false);
    did('paper', 'A throwaway account is open for you');
    say('paper', 'Linking your made-up tax number to the account');
    const { hash } = await linkSeller(s, seller.current, made.identifier);
    sent('paper', 'Linked your made-up tax number to the account, as a salted hash', hash);
  });

  const prove = step('prove', async () => {
    const start = performance.now();
    say('prove', 'Loading the prover');
    let last = 'Loading the prover…';
    const proof = await provePrivately(s, paper!.document, secret.current!, (text) => {
      if (text === last) return;
      last = text;
      did('prove', 'The prover is here');
      say('prove', 'Making the proof on this computer');
    });
    if (proof.tag !== 'IndiaProof') throw new Error('The prover gave something other than a proof.');
    evidence.current = proof;
    const proofSeconds = (performance.now() - start) / 1000;
    did('prove', `The proof took ${proofSeconds.toFixed(1)} seconds`);
    say('prove', 'The contract is checking the proof');
    const key = toHex(invoice!.key);
    // Before it is sent: without the secret nobody can ever be shown who the buyer is.
    keepBuyer(key, { id: invoice!.buyerGstin, secret: toHex(secret.current!) });
    const { hash } = await onceMore(
      1,
      () => earlier<Uint8Array>(s, invoice!.key, 'registered'),
      () =>
        callRegister<Uint8Array>(
          s,
          seller.current!,
          'register',
          { seller: seller.current!.address, evidence: proof, due: inTwoMonths() },
          [18],
        ),
    );
    sent('prove', 'Proof checked, invoice registered', hash);
    setRecord({ key, hash, proofBytes: proof.values[0].proof.length, proofSeconds });
  });

  const look = step('look', async () => {
    say('look', 'Asking Stellar’s server for the transaction');
    const bytes = await readBack(s, record!.hash);
    const claim = evidence.current!.values[0];
    const plainHash = identifierHash(fromHex(s.config.id_salt), invoice!.buyerGstin);
    const signature = paper!.document.trim().split('.')[2]!;
    const search = (what: string, shown: string, value: Uint8Array): Search => ({
      what,
      shown,
      found: holds(bytes, value),
    });
    setKept({
      bytes,
      hidden: [
        search('Your customer’s tax number', invoice!.buyerGstin, utf8(invoice!.buyerGstin)),
        search('The same number, hashed as the register hashes yours', short(toHex(plainHash), 12), plainHash),
        search('Your own tax number', invoice!.sellerGstin, utf8(invoice!.sellerGstin)),
        search('The invoice number', invoice!.documentNumber, utf8(invoice!.documentNumber)),
        search('The invoice reference number', short(invoice!.irn, 12), utf8(invoice!.irn)),
        search('The signature on the invoice', short(signature, 12), fromBase64Url(signature)),
      ],
      open: [
        search('The amount', money(invoice!.face, 'INR'), new Uint8Array(claim.total)),
        search(
          'The time of signing',
          moment(new Date(Number(invoice!.issued) * 1000).toISOString()),
          new Uint8Array(claim.issued),
        ),
        search('The invoice’s key in the register', short(record!.key, 12), fromHex(record!.key)),
        search(
          'Your account',
          short(seller.current!.address, 8),
          new Uint8Array(Address.fromString(seller.current!.address).toBuffer()),
        ),
      ],
    });
  });

  const again = step('open', async () => {
    say('open', 'Sending the whole QR code this time');
    try {
      await callRegister(s, seller.current!, 'register', {
        seller: seller.current!.address,
        evidence: { tag: 'IndiaQr', values: [utf8(paper!.document)] },
        due: inTwoMonths(),
      });
    } catch (e) {
      if (!(e instanceof CallError) || e.code !== 1) throw e;
      setRefusal(e.message);
      return;
    }
    throw new Error('The contract registered one invoice twice. That must never happen.');
  });

  const restart = () => {
    steps.reset();
    setPaper(undefined);
    setRecord(undefined);
    setKept(undefined);
    setWords('');
    setRefusal(undefined);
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
      about: `Your browser proves that the invoice carries the signature, and sends the proof in place of the invoice. The first time it downloads ${megabytes} MB; on our laptop that took ${seconds} seconds.`,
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

  const lineOf = (name: string, value: ReactNode) => (
    <>
      <dt className="text-ink-2">{name}</dt>
      <dd className="min-w-0 wrap-anywhere">{value}</dd>
    </>
  );
  return (
    <div className="wrap grid items-start gap-10 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <div>
        <StepList
          steps={PARTS}
          of={steps}
          ready={!!session}
          restart={restart}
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
              <button type="button" className="btn btn-line" onClick={restart}>
                Start again
              </button>
            </div>
          </section>
        )}
      </div>

      <aside aria-labelledby="paper" className="sheet lg:sticky lg:top-32">
        <div className="flex items-start justify-between gap-4 px-5 pt-5">
          <div>
            <h2 id="paper" className="tag text-[0.72rem]! leading-normal!">
              On your invoice
            </h2>
            <p className="figure mt-3 text-[2rem] leading-none font-semibold [font-stretch:110%]">
              {invoice ? money(invoice.face, 'INR') : <span className="text-ink-2">Nothing yet</span>}
            </p>
          </div>
          {invoice ? (
            <Seal id={toHex(invoice.key)} size={92} />
          ) : (
            <div className="size-[92px] rounded-full border border-dashed border-ink/40" aria-hidden="true" />
          )}
        </div>
        <dl className="mt-4 grid grid-cols-[6.5rem_1fr] gap-y-2 px-5 text-[0.95rem]">
          {lineOf('Customer', invoice ? <span className="mono">{invoice.buyerGstin}</span> : '…')}
          {lineOf('Seller', invoice ? <span className="mono">{invoice.sellerGstin}</span> : '…')}
          {lineOf('Number', invoice ? <span className="mono">{invoice.documentNumber}</span> : '…')}
          {lineOf('Reference', invoice ? <span className="mono">{short(invoice.irn, 12)}</span> : '…')}
        </dl>
        <div className="perf-x mt-5" aria-hidden="true" />
        <div className="px-5 pt-4 pb-5">
          <h2 className="tag text-[0.72rem]! leading-normal!">On the public ledger</h2>
          <div className="mt-3 text-[0.95rem]" aria-live="polite">
            {!record && <p className="text-ink-2">Nothing yet</p>}
            {record && (
              <dl className="grid grid-cols-[6.5rem_1fr] gap-y-2">
                {lineOf('Customer', <Struck />)}
                {lineOf('Seller', 'Your account, and a salted hash')}
                {lineOf('Number', <Struck />)}
                {lineOf('Reference', <Struck />)}
                {lineOf('Amount', <span className="figure">{money(invoice!.face, 'INR')}</span>)}
                {lineOf('Proof', <LevelChip level={3} test />)}
                {lineOf(
                  'Key',
                  <Link className="link mono" href={`/explorer?key=${record.key}`} target="_blank">
                    {record.key.slice(0, 12)}…
                  </Link>,
                )}
              </dl>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
