'use client';
import { Jurisdiction, fromHex, identifierHash, toHex } from '@pledge/sdk';
import { CallError, type Wallet, postTo } from '@pledge/wallet';
import { useEffect, useMemo, useRef, useState } from 'react';
import { QrInput } from '@/components/qr-input';
import { AmountHint, Done, LevelChip, Mock, Notice, TaskButton, useTask } from '@/components/ui';
import { CURRENCY, type DocumentKind, evidenceOf, readDocument } from '@/lib/evidence';
import { short } from '@/lib/format';
import { earlier, inTwoMonths, onceMore } from '@/lib/play';
import { post } from '@/lib/post';
import { PROOF_VERSION, keepBuyer, keptBuyer, provePrivately } from '@/lib/private';
import { privateRegister } from '@/lib/results';
import { type Session, act } from '@/lib/session';

/** What a proof keeps back of the facts shown beside the form. */
const PRIVATE = new Set(['Buyer', 'Number']);
const { first, download_bytes: download } = privateRegister.browser.one_thread;
const megabytes = Math.round((download.prover + download.public_setup) / 1e6);
const seconds = Math.round(first.total_ms / 1000);

/** Registers a signed invoice, a numbered one, or one with no proof at all. */
export function RegisterForm({
  kind,
  s,
  wallet,
  done,
}: {
  kind: DocumentKind;
  s: Session;
  wallet: Wallet;
  done: (key: string) => Promise<void>;
}) {
  const task = useTask();
  const [text, setText] = useState('');
  const [face, setFace] = useState('');
  const [made, setMade] = useState<string>();
  const [result, setResult] = useState<{ key: string; hash?: string }>();
  /** The registration that got no answer. Its next refusal may only mean that the first try went through. */
  const unsure = useRef<string>(undefined);
  /** The secret of the invoice in the form, until that invoice is registered. */
  const drawn = useRef<{ for: string; secret: Uint8Array }>(undefined);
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
      return readDocument(kind, text, face);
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
    const hidden = hide && good.buyer ? { id: good.buyer, key: toHex(good.key!) } : undefined;
    // One secret for each invoice, also when it is sent again: the ledger may already have what was made with it.
    const before = hidden && keptBuyer(hidden.key)?.secret;
    const form = `${text}\n${face}`;
    if (before) drawn.current = { for: form, secret: fromHex(before) };
    else if (drawn.current?.for !== form)
      drawn.current = { for: form, secret: crypto.getRandomValues(new Uint8Array(32)) };
    const { secret } = drawn.current;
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
    const open = evidenceOf(kind, { text, reading: good, seller: wallet.address, secret });
    const evidence = proof || open.evidence;
    // Before it is sent: without the secret nobody can ever be shown who the buyer is.
    if (hidden) keepBuyer(hidden.key, { id: hidden.id, secret: toHex(secret) });
    const lost = async () => (unsure.current === form ? earlier<Uint8Array>(s, open.key, 'registered') : undefined);
    const { value, hash } = await onceMore(1, lost, () =>
      act<Uint8Array>(s, wallet, 'register', { seller: wallet.address, evidence, due: inTwoMonths() }),
    ).catch((e: unknown) => {
      if (!(e instanceof CallError && e.code)) unsure.current = form;
      throw e;
    });
    unsure.current = drawn.current = undefined;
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
            <span>Amount in {CURRENCY[kind]}</span>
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
        <p className="text-[0.95rem] text-ink-2">The buyer gets 60 days to pay, counted from today.</p>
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
            <LevelChip level={{ IN: 3, BR: 2, NONE: 0 }[kind]} name={good.test ? 'TEST signature' : undefined} />
            <dl className="mt-4 grid grid-cols-[6.75rem_1fr] gap-y-1.5">
              {good.facts.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-ink-2">{k}</dt>
                  <dd className="break-all font-medium">
                    {v}
                    {hide && PRIVATE.has(k) && <span className="font-normal text-ok"> stays in this browser</span>}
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
