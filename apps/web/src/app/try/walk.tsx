'use client';
// The whole life of one invoice on one page. The visitor plays every part with
// throwaway keys, so there are no accounts to open or switch between.
import { type IndiaInvoice, Level, Status, parseIndiaQr, toHex, utf8 } from '@pledge/sdk';
import { CallError, type Wallet, keyWallet, simulate } from '@pledge/wallet';
import { Keypair } from '@stellar/stellar-sdk';
import Link from 'next/link';
import { useCallback, useRef, useState } from 'react';
import { Seal } from '@/components/seal';
import { type Step, StepList, useSteps } from '@/components/steps';
import { LevelChip, Mock, Notice, RecordLink, RefusalProof, StatusChip, Verdict } from '@/components/ui';
import type { InvoiceRecord, Receipt } from '@/lib/contract';
import { amount, atMost, money } from '@/lib/format';
import {
  type Refusal,
  type Rehearsal,
  callRegister,
  earlier,
  inTwoMonths,
  linkSeller,
  onceMore,
  pause,
  player,
  refuseInPublic,
  saleTo,
  testInvoice,
} from '@/lib/play';
import { type Session, act, balanceOf, createTestKey, registryCall, useSession } from '@/lib/session';

type Part = 'register' | 'finance' | 'again' | 'pay';
interface Money {
  seller?: bigint;
  factor?: bigint;
  buyer?: bigint;
}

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
  const s = session!;
  const steps = useSteps<Part>();
  const { say, sent, did, step } = steps;
  const [paper, setPaper] = useState<IndiaInvoice>();
  const [record, setRecord] = useState<InvoiceRecord>();
  const [money$, setMoney] = useState<Money>({});
  const [refusal, setRefusal] = useState<Refusal>();
  const cast = useRef<{
    seller?: Wallet;
    factor?: Promise<Wallet>;
    buyer?: Promise<Wallet>;
    rival?: Promise<Wallet | undefined>;
  }>({});
  /** Financier A's purchase, tried out while the invoice was still free. The refusal of Financier B needs it to reach the ledger. */
  const rehearsal = useRef<Rehearsal>(undefined);
  const receipt = useRef<Receipt>(undefined);
  const key = record && toHex(new Uint8Array(record.key));

  const balances = useCallback(async () => {
    const { seller, factor, buyer } = cast.current;
    const read = async (w?: Wallet | Promise<Wallet>) =>
      w ? balanceOf(s, s.config.tokens.USDC, (await w).address) : undefined;
    const [a, b, c] = await Promise.all([read(seller), read(factor), read(buyer)].map((p) => p.catch(() => undefined)));
    setMoney({ seller: a, factor: b, buyer: c });
  }, [s]);

  /** The record as the contract has it, once it shows `status`. */
  const reread = async (id: Uint8Array, status: number) => {
    for (let i = 0; i < 8; i++) {
      const { result } = await s.registry.record({ key: id });
      if (result && (result.status === status || i === 7)) {
        setRecord(result as unknown as InvoiceRecord);
        break;
      }
      await pause(1000);
    }
    await balances();
  };

  // The other two accounts are opened while the seller registers, so that nobody waits for them later.
  const openOthers = () => {
    for (const desk of ['factor', 'buyer'] as const) {
      const opening = player(s, desk, true);
      opening.then(
        () => void balances(),
        () => {
          if (cast.current[desk] === opening) cast.current[desk] = undefined;
        },
      );
      cast.current[desk] = opening;
    }
    // The contract looks at the record before it looks at anyone's money, so Financier B needs none.
    cast.current.rival ??= createTestKey(s).catch(() => {
      cast.current.rival = undefined;
      return undefined;
    });
  };

  const register = step('register', async () => {
    openOthers();
    say('register', 'Making an invoice and signing it with the TEST key');
    const made = await testInvoice(500 + Math.random() * 400);
    const invoice = parseIndiaQr(made.document);
    setPaper(invoice);
    did('register', `The invoice is signed: number ${invoice.documentNumber}, ${money(invoice.face, 'INR')}`);

    say('register', 'Opening a throwaway account for the seller');
    const seller = (cast.current.seller ??= await player(s, 'seller', false));
    did('register', 'A throwaway account is open for the seller');
    void balances();

    say('register', 'Linking the seller’s made-up tax number to the account');
    const link = await linkSeller(s, seller, made.identifier);
    sent('register', 'Linked the seller’s made-up tax number to the account', link.hash);

    say('register', 'The contract is checking the signature');
    const added = await callRegister(
      s,
      seller,
      'register',
      {
        seller: seller.address,
        evidence: { tag: 'IndiaQr', values: [utf8(made.document)] },
        due: inTwoMonths(),
      },
      [18],
    );
    sent(
      'register',
      `Signature checked. ${money(invoice.face, 'INR')} registered, read from the signed document`,
      added.hash,
    );
    await reread(invoice.key, Status.Registered);

    say('register', 'Offering it to every financier');
    const token = s.config.tokens.USDC;
    const quote = (await s.registry.quote_max_advance({ key: invoice.key, token })).result.unwrap();
    const offered = await callRegister(
      s,
      seller,
      'ask',
      {
        seller: seller.address,
        key: invoice.key,
        // Half a percent of room, because the exchange rate moves between now and the sale.
        ask: {
          token,
          min_advance: (quote * 995n) / 1000n,
          expires: BigInt(Math.floor(Date.now() / 1000) + 30 * 86_400),
          financier: undefined,
        },
      },
      [20],
    );
    sent('register', 'Offered to every financier', offered.hash);
  });

  const finance = step('finance', async () => {
    say('finance', 'Waiting for Financier A’s test money');
    if (!cast.current.factor) openOthers();
    const a = await cast.current.factor!;
    const token = s.config.tokens.USDC;
    const id = new Uint8Array(record!.key);
    say('finance', 'Locking the invoice and paying the seller');
    const advance = (await s.registry.quote_max_advance({ key: id, token })).result.unwrap();
    const args = { factor: a.address, key: id, advance, token, min_level: Level.GovSigned };
    // A try whose answer got lost may have bought the invoice, and after that it is too late to rehearse.
    rehearsal.current ??= await simulate(s.net, registryCall(s, 'pledge', args), undefined, a.address).catch(
      () => undefined,
    );
    const { value, hash } = await onceMore(
      2,
      () => saleTo(s, id, a.address),
      () => callRegister<Receipt>(s, a, 'pledge', args, [20, 21]),
    );
    receipt.current = value;
    sent('finance', `${atMost(value.advance)} USDC went to the seller, and the record now names Financier A`, hash);
    await reread(id, Status.Pledged);
  });

  const again = step('again', async () => {
    say('again', 'Asking the contract to sell it once more');
    const b = (await cast.current.rival) ?? keyWallet(Keypair.random(), s.net.server, s.net.passphrase);
    const args = {
      factor: b.address,
      key: new Uint8Array(record!.key),
      advance: receipt.current!.advance,
      token: s.config.tokens.USDC,
      min_level: Level.GovSigned,
    };
    try {
      await act(s, b, 'pledge', args);
    } catch (e) {
      if (!(e instanceof CallError) || e.code !== 2) throw e;
      const refused: Refusal = { message: e.message };
      setRefusal(refused);
      void refuseInPublic(s, b, registryCall(s, 'pledge', args), rehearsal.current).then((proof) =>
        setRefusal((now) => (now === refused ? { ...now, ...proof } : now)),
      );
      return;
    }
    throw new Error('The contract accepted a second sale. That must never happen.');
  });

  const pay = step('pay', async () => {
    say('pay', 'Waiting for the buyer’s test money');
    if (!cast.current.buyer) openOthers();
    const buyer = await cast.current.buyer!;
    say('pay', 'Paying the invoice');
    const id = new Uint8Array(record!.key);
    const { value, hash } = await onceMore(
      17,
      () => earlier<bigint>(s, id, 'paid'),
      () =>
        callRegister<bigint>(
          s,
          buyer,
          'pay',
          { payer: buyer.address, key: id, amount: receipt.current!.owed, token: s.config.tokens.USDC },
          [17],
        ),
    );
    sent('pay', `${amount(value)} USDC went straight to Financier A, who holds the invoice`, hash);
    await reread(id, Status.Paid);
  });

  const restart = () => {
    steps.reset();
    setPaper(undefined);
    setRecord(undefined);
    setRefusal(undefined);
    receipt.current = undefined;
    rehearsal.current = undefined;
  };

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
            {(
              [
                ['Seller', money$.seller],
                ['Financier A', money$.factor],
                ['Buyer', money$.buyer],
              ] as const
            ).map(([who, n]) => (
              <p key={who}>
                <span className="block text-ink-2">{who}</span>
                <span className="figure font-semibold">{n === undefined ? '…' : `${amount(n)} USDC`}</span>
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
              {atMost(receipt.current!.advance)} USDC and got {amount(receipt.current!.owed)} USDC back. Financier B
              lost nothing.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <RecordLink id={key!} />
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

      <aside aria-labelledby="slip" className="sheet lg:sticky lg:top-32">
        <div className="flex items-start justify-between gap-4 px-5 pt-5">
          <div>
            <h2 id="slip" className="tag text-[0.72rem]! leading-normal!">
              The record in the register
            </h2>
            <p className="figure mt-3 text-[2rem] leading-none font-semibold [font-stretch:110%]">
              {record ? (
                money(record.face, record.currency)
              ) : paper ? (
                money(paper.face, 'INR')
              ) : (
                <span className="text-ink-2">Nothing yet</span>
              )}
            </p>
            {paper && !record && <p className="mt-2 text-[0.9rem] text-ink-2">Signed, and not in the register yet.</p>}
          </div>
          {key || paper ? (
            <Seal id={key ?? toHex(paper!.key)} size={92} />
          ) : (
            <div className="size-[92px] rounded-full border border-dashed border-ink/40" aria-hidden="true" />
          )}
        </div>
        <dl className="mt-4 grid grid-cols-[6.5rem_1fr] gap-y-2 px-5 text-[0.95rem]" aria-live="polite">
          <dt className="text-ink-2">Status</dt>
          <dd>
            {record ? (
              <StatusChip key={record.status} status={record.status} animate={record.status === Status.Pledged} />
            ) : (
              'Not registered'
            )}
          </dd>
          <dt className="text-ink-2">Proof</dt>
          <dd>{record ? <LevelChip level={record.level} test={record.test_key} /> : 'None'}</dd>
          <dt className="text-ink-2">Owner</dt>
          <dd>{record?.owner ? 'Financier A' : 'Nobody'}</dd>
          <dt className="text-ink-2">Owed</dt>
          <dd className="figure">{record?.owner ? `${amount(record.owed - record.paid)} USDC` : '0.00 USDC'}</dd>
          <dt className="text-ink-2">Key</dt>
          <dd>
            {key ? (
              <Link className="link mono" href={`/explorer?key=${key}`} target="_blank">
                {key.slice(0, 12)}…
              </Link>
            ) : (
              '…'
            )}
          </dd>
        </dl>
        <div className="perf-x mt-5" aria-hidden="true" />
        <div className="px-5 pt-4 pb-5">
          <h2 className="tag text-[0.72rem]! leading-normal!">Who has the money</h2>
          <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-1.5" aria-live="polite">
            {(
              [
                ['Seller', money$.seller],
                ['Financier A', money$.factor],
                ['Buyer', money$.buyer],
              ] as const
            ).map(([who, n]) => (
              <div key={who} className="contents">
                <dt>{who}</dt>
                <dd className="figure text-right font-semibold">{n === undefined ? '…' : `${amount(n)} USDC`}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-[0.9rem] text-ink-2">
            Test USDC from a demo treasury. The network fees are paid for you.
          </p>
        </div>
      </aside>
    </div>
  );
}
