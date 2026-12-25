'use client';
import {
  Jurisdiction,
  Status,
  type Evidence,
  fromHex,
  identifierHash,
  parseChave,
  parseIndiaQr,
  sha256,
  toHex,
  utf8,
} from '@pledge/sdk';
import { CallError, type Wallet, postTo } from '@pledge/wallet';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { WithAccount } from '@/components/account';
import { ShareBuyer } from '@/components/hidden-buyer';
import { InvoiceLine } from '@/components/invoice-line';
import { QrInput } from '@/components/qr-input';
import { Fold } from '@/components/run';
import { AddressHint, AmountHint, Done, Id, LevelChip, Mock, Notice, TaskButton, useTask } from '@/components/ui';
import { bytes32, call, explainVault } from '@/lib/market';
import { DISPUTED, amount, atMost, day, money, parseAmount, short } from '@/lib/format';
import { earlier, onceMore } from '@/lib/play';
import { PROOF_VERSION, keepBuyer, keptBuyer, provePrivately } from '@/lib/private';
import { useRecent } from '@/lib/recent';
import { type Row, useApi } from '@/lib/records';
import { privateRegister } from '@/lib/results';
import { type Session, act, byBank, isAddress, useSession } from '@/lib/session';

type Kind = 'IN' | 'BR' | 'ACK' | 'NONE';
const KINDS: { kind: Kind; name: string; level: number }[] = [
  { kind: 'IN', name: 'India e-invoice', level: 3 },
  { kind: 'BR', name: 'Brazil NF-e', level: 2 },
  { kind: 'ACK', name: 'Ask the buyer to confirm', level: 1 },
  { kind: 'NONE', name: 'No proof', level: 0 },
];
const inDays = (n: number) => BigInt(Math.floor(Date.now() / 1000) + n * 86_400);
const post = async <T,>(path: string, body: object): Promise<T> => {
  const r = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const answer = (await r.json()) as T & { error?: string };
  if (!r.ok) throw new Error(answer.error ?? 'The service did not answer.');
  return answer;
};

export function SellerDesk() {
  return (
    <WithAccount
      desk="seller"
      why="The account owns your invoices and receives the advance."
      seal="/seller"
      steps={[
        'Open an account. Fees are paid for you.',
        'Register an invoice: paste a signed QR code or a document number, make a test invoice, or ask the buyer to confirm it.',
        'Offer it to every financier, or only to the vault, which finances it if it meets the vault’s rules.',
        'The first financier to take it pays your advance in the same transaction. After that the contract refuses everyone else.',
      ]}
    >
      {(s, wallet, { refresh }) => <Desk s={s} wallet={wallet} refresh={refresh} />}
    </WithAccount>
  );
}

function Desk({ s, wallet, refresh }: { s: Session; wallet: Wallet; refresh: () => void }) {
  const [kind, setKind] = useState<Kind>('IN');
  const mine = useApi<{ records: Row[] }>(`/api/records?seller=${wallet.address}&limit=50`, 8);
  const recent = useRecent(s);
  const invoices = recent.merge(mine.data?.records);
  const changed = async (key: string) => {
    await recent.refresh(key);
    void mine.reload();
  };
  const [paid, setPaid] = useState<{ key: string; usdc: string }>();
  const exposure = useApi<{ exposure: Record<string, string> }>(`/api/seller/${wallet.address}/exposure`, 15);
  const open = Object.entries(exposure.data?.exposure ?? {}).filter(([, v]) => v !== '0');
  return (
    <>
      <section className="wrap mt-12" aria-labelledby="register">
        <h2 id="register">Register an invoice</h2>
        <div
          role="tablist"
          aria-label="Kind of invoice"
          className="mt-6 flex flex-wrap gap-x-1 border-b-[3px] border-ink"
        >
          {KINDS.map((k) => (
            <button
              key={k.kind}
              role="tab"
              type="button"
              id={`tab-${k.kind}`}
              aria-controls="form"
              aria-selected={kind === k.kind}
              tabIndex={kind === k.kind ? 0 : -1}
              onClick={() => setKind(k.kind)}
              onKeyDown={(e) => {
                const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? KINDS.length - 1 : 0;
                if (!step) return;
                const next = KINDS[(KINDS.findIndex((x) => x.kind === kind) + step) % KINDS.length]!;
                setKind(next.kind);
                document.getElementById(`tab-${next.kind}`)?.focus();
              }}
              className="min-h-11 px-4 py-2 font-medium aria-selected:bg-ink aria-selected:text-white"
            >
              {k.name} <span className="opacity-75">L{k.level}</span>
            </button>
          ))}
        </div>
        <div id="form" role="tabpanel" aria-labelledby={`tab-${kind}`} className="sheet border-t-0! p-5 md:p-7">
          {kind === 'ACK' ? (
            <AskBuyer wallet={wallet} />
          ) : (
            <RegisterForm key={kind} kind={kind} s={s} wallet={wallet} done={changed} />
          )}
        </div>
      </section>

      <section className="wrap mt-16" aria-labelledby="mine">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <h2 id="mine">Your invoices</h2>
          <Link className="link" href="/withdraw">
            Withdraw USDC to a bank
          </Link>
        </div>
        {open.length > 0 && (
          <p className="mt-3 text-ink-2">
            Financed without government or issuer proof: {open.map(([c, v]) => money(v, c)).join(', ')}. Every financier
            can see this total.
          </p>
        )}
        {mine.error && (
          <div className="mt-4">
            <Notice tone="bad">{mine.error}</Notice>
          </div>
        )}
        {paid && (
          <div className="mt-4">
            <Notice tone="good">
              The vault paid you {paid.usdc} USDC for invoice <span className="mono">{paid.key.slice(0, 8)}</span>. It
              now holds the invoice, and the buyer&rsquo;s payment will go to its depositors.
            </Notice>
          </div>
        )}
        <div className="sheet rows mt-6">
          {invoices?.length === 0 && (
            <p className="px-5 py-6">Nothing here yet. Register an invoice above, and offer it from this list.</p>
          )}
          {invoices?.map((r) => (
            <InvoiceLine key={r.key} row={r}>
              <ShareBuyer id={r.key} buyerRef={r.buyer_ref} />
              {byBank(s.config, r) && r.status !== Status.Paid && (
                <p className="max-w-[68ch] text-[0.95rem]">
                  Taken by <Id value={r.owner!} kind={r.owner!.startsWith('C') ? 'contract' : 'account'} />, who pays
                  you outside the register. We cannot see whether they did, so look at your bank account.
                </p>
              )}
              {r.status === Status.Registered && (
                <Offer
                  s={s}
                  wallet={wallet}
                  row={r}
                  done={() => changed(r.key)}
                  financed={(usdc) => {
                    setPaid({ key: r.key, usdc });
                    refresh();
                  }}
                />
              )}
              {r.status === Status.Disputed && <p className="max-w-[68ch] text-[0.95rem]">{DISPUTED}</p>}
            </InvoiceLine>
          ))}
        </div>
      </section>
    </>
  );
}

/** What a proof keeps back of the facts shown beside the form. */
const PRIVATE = new Set(['Buyer', 'Number']);
const { first, download_bytes: download } = privateRegister.browser.one_thread;
const megabytes = Math.round((download.prover + download.public_setup) / 1e6);
const seconds = Math.round(first.total_ms / 1000);

function RegisterForm({
  kind,
  s,
  wallet,
  done,
}: {
  kind: 'IN' | 'BR' | 'NONE';
  s: Session;
  wallet: Wallet;
  done: (key: string) => Promise<void>;
}) {
  const task = useTask();
  const [text, setText] = useState('');
  const [face, setFace] = useState('');
  const [made, setMade] = useState<string>();
  const [result, setResult] = useState<{ key: string; hash?: string }>();
  /** The invoice whose registration got no answer. Its next refusal may only mean that the first try went through. */
  const unsure = useRef<Uint8Array>(undefined);
  const currency = { IN: 'INR', BR: 'BRL', NONE: 'USD' }[kind];
  const [canHide, setCanHide] = useState(false);
  const [hide, setHide] = useState(false);
  const [step, setStep] = useState<string>();
  useEffect(() => {
    if (kind === 'IN')
      s.registry.version().then(
        (t) => setCanHide(t.result >= PROOF_VERSION),
        () => undefined,
      );
  }, [kind, s]);

  const preview = useMemo(() => {
    if (!text.trim()) return undefined;
    try {
      if (kind === 'IN') {
        const i = parseIndiaQr(text);
        return {
          id: i.sellerGstin,
          buyer: i.buyerGstin,
          face: i.face,
          key: i.key,
          test: i.issuer === 'TEST',
          facts: [
            ['Seller', i.sellerGstin],
            ['Buyer', i.buyerGstin],
            ['Number', i.documentNumber],
            ['Issued', day(i.issued)],
            ['Amount', money(i.face, 'INR')],
            ['Signed by', i.issuer === 'TEST' ? 'TEST key, not a government' : i.issuer],
          ],
        };
      }
      if (kind === 'BR') {
        const c = parseChave(text);
        return {
          id: c.issuer,
          face: parseAmount(face, 2),
          key: c.key,
          facts: [
            ['Issuer', c.issuer],
            ['Number', c.number],
            ['Issued', `${String(c.month).padStart(2, '0')}/${c.year}`],
          ],
        };
      }
      return { id: undefined, face: parseAmount(face, 2), key: undefined, facts: [] };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [kind, text, face]);
  const good = preview && !('error' in preview) ? preview : undefined;

  const example = async () => {
    if (kind === 'NONE') {
      setText(`Invoice ${Math.floor(Math.random() * 9000) + 1000}`);
      setFace('120.00');
      return;
    }
    const d = await post<{ document: string; identifier: string }>('/api/demo/invoice', {
      country: kind,
      total: 400 + Math.round(Math.random() * 80_000) / 100,
    });
    setText(d.document);
    setMade(d.identifier);
    if (kind === 'BR') setFace('64.80');
  };

  const register = async () => {
    if (!good?.face) return;
    setResult(undefined);
    const hidden = hide && good.buyer ? { id: good.buyer, key: toHex(good.key) } : undefined;
    // One secret for each invoice: the ledger may already have a proof made with it.
    const before = hidden && keptBuyer(hidden.key)?.secret;
    const secret = before ? fromHex(before) : crypto.getRandomValues(new Uint8Array(32));
    const proof = hidden && (await provePrivately(s, text, secret, setStep).finally(() => setStep(undefined)));
    if (good.id) {
      const jurisdiction = kind === 'IN' ? Jurisdiction.India : Jurisdiction.Brazil;
      const id = identifierHash(fromHex(s.config.id_salt), good.id);
      const bound = (await s.registry.binding({ jurisdiction, id })).result;
      if (bound !== wallet.address) {
        await act(
          s,
          wallet,
          'bind',
          { account: wallet.address, jurisdiction, id },
          postTo('/api/demo/bind', { identifier: good.id }),
        );
      }
    }
    const evidence: Evidence = proof
      ? proof
      : kind === 'IN'
        ? { tag: 'IndiaQr', values: [utf8(text.trim())] }
        : kind === 'BR'
          ? {
              tag: 'BrazilNfe',
              values: [
                {
                  chave: utf8(text.replace(/\s/g, '')),
                  buyer_ref: crypto.getRandomValues(new Uint8Array(32)),
                  face: good.face,
                },
              ],
            }
          : {
              tag: 'Unverified',
              values: [
                {
                  commitment: sha256(secret, utf8(text.trim())),
                  buyer_ref: crypto.getRandomValues(new Uint8Array(32)),
                  face: good.face,
                  currency,
                },
              ],
            };
    // Before it is sent: without the secret nobody can ever be shown who the buyer is.
    if (hidden) keepBuyer(hidden.key, { id: hidden.id, secret: toHex(secret) });
    const lost = async () =>
      unsure.current && unsure.current === good.key ? earlier<Uint8Array>(s, unsure.current, 'registered') : undefined;
    const { value, hash } = await onceMore(1, lost, () =>
      act<Uint8Array>(s, wallet, 'register', { seller: wallet.address, evidence, due: inDays(60) }),
    ).catch((e: unknown) => {
      if (!(e instanceof CallError && e.code)) unsure.current = good.key;
      throw e;
    });
    const key = toHex(new Uint8Array(value));
    await done(key);
    setResult({ key, hash });
    setText('');
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[1.25fr_1fr]">
      <div className="grid content-start gap-5">
        {kind === 'IN' && <QrInput value={text} onChange={setText} />}
        {kind === 'BR' && (
          <label className="field">
            <span>44-digit access key</span>
            <input
              className="input mono text-[0.9rem]!"
              inputMode="numeric"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        )}
        {kind === 'NONE' && (
          <label className="field">
            <span>Your description</span>
            <input className="input" value={text} onChange={(e) => setText(e.target.value)} />
            <small className="text-ink-2">Only a salted hash is stored.</small>
          </label>
        )}
        {kind !== 'IN' && (
          <label className="field max-w-60">
            <span>Amount in {currency}</span>
            <input
              className="input figure"
              inputMode="decimal"
              value={face}
              onChange={(e) => setFace(e.target.value)}
            />
          </label>
        )}
        {kind !== 'IN' && <AmountHint text={face} decimals={2} />}
        {kind === 'IN' && canHide && (
          <label className="flex max-w-[60ch] items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 size-5 shrink-0 accent-ink"
              checked={hide}
              disabled={task.busy !== undefined}
              onChange={(e) => setHide(e.target.checked)}
            />
            <span>
              <strong>Hide my buyer.</strong>{' '}
              <span className="text-ink-2">
                Your browser proves that the government signed the invoice, and publishes the proof in place of the QR
                code. The first proof downloads {megabytes} MB and took {seconds} seconds on our laptop.
              </span>
            </span>
          </label>
        )}
        <div className="flex flex-wrap gap-3">
          <TaskButton
            task={task}
            name="register"
            busyText={step ?? (good?.id ? 'Linking and registering…' : 'Registering…')}
            disabled={!good?.face}
            onRun={register}
          >
            Register invoice
          </TaskButton>
          <TaskButton task={task} name="example" busyText="Making one…" className="btn btn-line" onRun={example}>
            Make a test invoice
          </TaskButton>
        </div>
        {task.error && <Notice tone="bad">{task.error}</Notice>}
        {result && <Done hash={result.hash}>Registered. The invoice is in your list below, ready to offer.</Done>}
      </div>
      <div className="margin-line pl-5" aria-live="polite">
        {!preview && (
          <p className="text-ink-2">
            {
              {
                IN: 'Paste the text of a signed QR code, read it from a picture, or make a test invoice.',
                BR: 'Type the access key printed on the invoice, or make a test invoice.',
                NONE: 'Use this when nobody can confirm the invoice. Financiers see that nothing was proven.',
              }[kind]
            }
          </p>
        )}
        {preview && 'error' in preview && <p className="text-red">{preview.error}</p>}
        {good && (
          <>
            <LevelChip
              level={{ IN: 3, BR: 2, NONE: 0 }[kind]}
              name={'test' in good && good.test ? 'TEST signature' : undefined}
            />
            <dl className="mt-4 grid grid-cols-[6.75rem_1fr] gap-y-1.5">
              {good.facts.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-ink-2">{k}</dt>
                  <dd className="break-all font-medium">
                    {v}
                    {hide && PRIVATE.has(k!) && <span className="font-normal text-ok"> stays in this browser</span>}
                  </dd>
                </div>
              ))}
              {good.key && (
                <div className="contents">
                  <dt className="text-ink-2">Register key</dt>
                  <dd className="mono self-center">{short(toHex(good.key), 12)}</dd>
                </div>
              )}
            </dl>
            {good.id &&
              (made === good.id ? (
                <p className="mt-4 text-[0.95rem] text-ink-2">
                  <Mock /> This tax number is made up. The demo links it to your account when you register.
                </p>
              ) : (
                <p className="mt-4 text-[0.95rem] text-ink-2">
                  Registering links this tax number to your account. The demo only does that for made-up numbers.
                </p>
              ))}
            {kind !== 'NONE' && (
              <p className="mt-2 text-[0.95rem] text-ink-2">
                {hide
                  ? 'The amount, the time of signing and a hash of your tax number become public. A hidden buyer has no payment record and cannot dispute the invoice here, so tell your financier who it is: you get a link for that.'
                  : 'The document is public once registered. Use test invoices here.'}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function AskBuyer({ wallet }: { wallet: Wallet }) {
  const { session } = useSession();
  const task = useTask();
  const [buyer, setBuyer] = useState('');
  const [number, setNumber] = useState('');
  const [face, setFace] = useState('');
  const [sent, setSent] = useState(false);
  const demoBuyer = session?.wallets.buyer?.address;
  useEffect(() => {
    if (demoBuyer) setBuyer((b) => b || demoBuyer);
  }, [demoBuyer]);
  const units = parseAmount(face, 2);
  const submit = async () => {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    setSent(false);
    await post('/api/ack-requests', {
      buyer: buyer.trim(),
      seller: wallet.address,
      invoice_ref: toHex(sha256(salt, utf8(number.trim()))),
      face: String(units),
      currency: 'USD',
      due: Number(inDays(60)),
    });
    setSent(true);
    // A second press would send the buyer a second request for the same invoice.
    setNumber('');
    setFace('');
  };
  return (
    <div className="grid max-w-xl gap-5">
      <p>The buyer signs for the debt, which registers the invoice for you. It works in any country.</p>
      <label className="field">
        <span>Buyer&rsquo;s account</span>
        <input className="input mono text-[0.85rem]!" value={buyer} onChange={(e) => setBuyer(e.target.value)} />
        <small className="text-ink-2">
          {demoBuyer ? (
            'Filled in with the buyer account in this browser.'
          ) : (
            <>
              To play both sides, open an account on the{' '}
              <Link className="link" href="/buyer">
                buyer page
              </Link>{' '}
              first.
            </>
          )}
        </small>
      </label>
      <AddressHint text={buyer} />
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="field">
          <span>Invoice number</span>
          <input className="input" value={number} onChange={(e) => setNumber(e.target.value)} />
          <small className="text-ink-2">The buyer gets only a hash of it, so tell them which invoice you mean.</small>
        </label>
        <label className="field">
          <span>Amount in USD</span>
          <input className="input figure" inputMode="decimal" value={face} onChange={(e) => setFace(e.target.value)} />
        </label>
      </div>
      <AmountHint text={face} decimals={2} />
      <div>
        <TaskButton
          task={task}
          name="ask"
          busyText="Sending…"
          disabled={!isAddress(buyer.trim()) || !number.trim() || !units}
          onRun={submit}
        >
          Send to the buyer
        </TaskButton>
      </div>
      {task.error && <Notice tone="bad">{task.error}</Notice>}
      {sent && (
        <Notice tone="good">
          Sent. The buyer sees it on the{' '}
          <Link className="link" href="/buyer">
            buyer page
          </Link>{' '}
          and confirms with one signature.
        </Notice>
      )}
    </div>
  );
}

function Offer({
  s,
  wallet,
  row,
  done,
  financed,
}: {
  s: Session;
  wallet: Wallet;
  row: Row;
  done: () => Promise<void>;
  financed: (usdc: string) => void;
}) {
  const task = useTask();
  const [quote, setQuote] = useState<bigint>();
  /** Who the offer is for, if not for everyone. */
  const [only, setOnly] = useState<string>();
  const [one, setOne] = useState('');
  const vault = s.config.vault;
  useEffect(() => {
    s.registry.quote_max_advance({ key: fromHex(row.key), token: s.config.tokens.USDC }).then(
      (t) => setQuote(t.result.isOk() ? t.result.unwrap() : undefined),
      () => undefined,
    );
    if (row.offered > 0) {
      s.registry.offer({ key: fromHex(row.key) }).then(
        (t) => setOnly(t.result?.financier ?? undefined),
        () => undefined,
      );
    }
  }, [s, row.key, row.offered]);
  const toVault = !!vault && only === vault;
  const [offered, setOffered] = useState<string>();
  const ask = (open: boolean, financier?: string) => async () => {
    const { hash } = await act(s, wallet, 'ask', {
      seller: wallet.address,
      key: fromHex(row.key),
      // Half a percent of room, because the exchange rate moves between now and the sale.
      ask: open
        ? { token: s.config.tokens.USDC, min_advance: ((quote ?? 1n) * 995n) / 1000n, expires: inDays(30), financier }
        : undefined,
    });
    setOffered(open && !financier ? hash : undefined);
    setOnly(open ? financier : undefined);
    await done();
  };
  const finance = async () => {
    const { value } = await call<bigint>(s, wallet, vault!, 'finance', [bytes32(row.key)], explainVault);
    financed(amount(value));
    await done();
  };
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      {row.offered > 0 && toVault && (
        <>
          <span>On offer to the vault only.</span>
          <TaskButton
            task={task}
            name="finance"
            busyText="The vault is checking its rules…"
            className="btn btn-small"
            onRun={finance}
          >
            Have the vault finance it
          </TaskButton>
          <TaskButton
            task={task}
            name="ask"
            busyText="Withdrawing…"
            className="btn btn-line btn-small"
            onRun={ask(false)}
          >
            Withdraw offer
          </TaskButton>
        </>
      )}
      {row.offered > 0 && !toVault && (
        <>
          <span>
            {only ? (
              <>
                On offer to <Id value={only} kind={only.startsWith('C') ? 'contract' : 'account'} /> only.
              </>
            ) : (
              'On offer to every financier.'
            )}
          </span>
          <TaskButton
            task={task}
            name="ask"
            busyText="Withdrawing…"
            className="btn btn-line btn-small"
            onRun={ask(false)}
          >
            Withdraw offer
          </TaskButton>
        </>
      )}
      {!row.offered && (
        <>
          <span>{quote ? `You can get up to ${atMost(quote)} USDC for it today.` : 'Reading the exchange rate…'}</span>
          <TaskButton
            task={task}
            name="ask"
            busyText="Offering…"
            className="btn btn-small"
            disabled={!quote}
            onRun={ask(true)}
          >
            Offer it
          </TaskButton>
          {vault && (
            <TaskButton
              task={task}
              name="vault"
              busyText="Offering…"
              className="btn btn-line btn-small"
              disabled={!quote}
              onRun={ask(true, vault)}
            >
              Offer it to the vault
            </TaskButton>
          )}
          <Fold title="Offer it to one account or contract" className="basis-full">
            <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(e) => e.preventDefault()}>
              <label className="field grow">
                <span>Address of the financier, or of your own contract</span>
                <input
                  className="input mono text-[0.85rem]!"
                  value={one}
                  onChange={(e) => setOne(e.target.value.trim())}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="G… or C…"
                />
              </label>
              <TaskButton
                task={task}
                name="one"
                busyText="Offering…"
                className="btn btn-line btn-small"
                disabled={!quote || !isAddress(one)}
                onRun={ask(true, one)}
              >
                Offer it to this one
              </TaskButton>
              <AddressHint text={one} />
            </form>
            <p className="mt-2 max-w-[68ch] text-[0.92rem] text-ink-2">
              Only that address can then take it. It can also take it{' '}
              <strong className="text-ink">without paying you here</strong>, for example to pay you by bank, and the
              register does not see whether it did. So name only a financier you have an agreement with, or a contract
              whose code pays you.{' '}
              <a
                className="link"
                href="https://github.com/Prashant-thakur77/pledge/blob/main/docs/integrate.md#from-a-soroban-contract"
              >
                How a contract takes an invoice
              </a>
            </p>
          </Fold>
        </>
      )}
      {row.offered > 0 && !toVault && offered && (
        <div className="basis-full">
          <Done hash={offered} next={{ href: `/factor?key=${row.key}`, text: 'Next: finance it as a financier' }}>
            Offered.
          </Done>
        </div>
      )}
      {task.error && (
        <span role="alert" className="basis-full text-red">
          {task.error}
        </span>
      )}
    </div>
  );
}
