'use client';
import { fromHex } from '@pledge/sdk';
import type { Wallet } from '@pledge/wallet';
import { useEffect, useState } from 'react';
import { Fold } from '@/components/run';
import { AddressHint, Done, Id, TaskButton, TaskError, useTask } from '@/components/ui';
import { amount, atMost } from '@/lib/format';
import { bytes32, call, explainVault } from '@/lib/market';
import { quoteOf, useQuote } from '@/lib/quote';
import type { Row } from '@/lib/records';
import { seenThrough } from '@/lib/recover';
import { type Session, act, isAddress } from '@/lib/session';

/** How long an offer stays open. */
const OFFER_DAYS = 30;

/** Offers a registered invoice to everyone, to the vault or to one address, and takes the offer back. */
export function Offer({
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
  const { most: quote, error: noQuote, again } = useQuote(s, row.key);
  /** Who the offer is for, an address or null for everyone, and when it ends, in milliseconds. Undefined until the contract has said. */
  const [offer, setOffer] = useState<{ only: string | null; until: number }>();
  const [, setNow] = useState(0);
  const [one, setOne] = useState('');
  const vault = s.config.vault;
  const { registry } = s;
  useEffect(() => {
    if (!row.offered) return;
    registry.offer({ key: fromHex(row.key) }).then(
      ({ result }) => {
        // The index may know of an offer before the server that was asked, which then still has none, or the one before it.
        if (!result) return;
        const found = { only: result.financier ?? null, until: Number(result.expires) * 1000 };
        setOffer((known) => (known && known.until > found.until ? known : found));
      },
      () => undefined,
    );
  }, [registry, row.key, row.offered, row.last_event]);
  useEffect(() => {
    const left = offer && offer.until - Date.now();
    // A browser counts no further than about 24 days.
    if (!left || left < 0 || left > 2 ** 31 - 1) return;
    const timer = setTimeout(() => setNow(Date.now()), left + 1000);
    return () => clearTimeout(timer);
  }, [offer]);
  const only = offer?.only;
  const over = row.offered > 0 && !!offer && offer.until <= Date.now();
  const standing = row.offered > 0 && !over;
  const toVault = !!vault && only === vault;
  const [offered, setOffered] = useState<string>();
  const ask = (open: boolean, financier?: string) => async () => {
    // The price on the page may be hours old, and a minimum above today's price would shut every financier out.
    const today = open ? await quoteOf(s, row.key) : 0n;
    const expires = Math.floor(Date.now() / 1000) + OFFER_DAYS * 86_400;
    const { hash } = await act(s, wallet, 'ask', {
      seller: wallet.address,
      key: fromHex(row.key),
      // Half a percent of room, because the exchange rate moves between now and the sale.
      ask: open
        ? {
            token: s.config.tokens.USDC,
            min_advance: (today * 995n) / 1000n,
            expires: BigInt(expires),
            financier,
          }
        : undefined,
    });
    setOffered(open && !financier ? hash : undefined);
    setOffer(open ? { only: financier ?? null, until: expires * 1000 } : undefined);
    if (!open) again();
    await done();
  };
  const finance = async () => {
    const { value } = await seenThrough(s, row.key, { shown: (r) => r.owner === vault, event: 'pledged' }, () =>
      call<bigint>(s, wallet, vault!, 'finance', [bytes32(row.key)], explainVault),
    );
    financed(amount(value));
    await done();
  };
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
      {standing && toVault && (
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
      {standing && !toVault && (
        <>
          <span>
            {only ? (
              <>
                On offer to <Id value={only} kind="address" /> only.
              </>
            ) : only === null ? (
              'On offer to every financier.'
            ) : (
              'On offer.'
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
      {!standing && (
        <>
          {over && <span>The time for your offer is over, and nobody took it.</span>}
          {noQuote ? (
            <span className="text-red">
              {noQuote}{' '}
              <button type="button" className="link" onClick={again}>
                Ask for the price again
              </button>
            </span>
          ) : (
            <span>
              {quote ? `You can get up to ${atMost(quote)} USDC for it today.` : 'Reading the exchange rate…'}
            </span>
          )}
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
      {standing && !toVault && offered && (
        <div className="basis-full">
          <Done hash={offered} next={{ href: `/factor?key=${row.key}`, text: 'Next: finance it as a financier' }}>
            Offered.
          </Done>
        </div>
      )}
      <TaskError task={task} className="basis-full" />
    </div>
  );
}
