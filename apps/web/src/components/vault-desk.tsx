'use client';
import type { Wallet } from '@pledge/wallet';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { WithAccount } from './account';
import { AmountHint, FieldRow, Notice, TaskButton, useTask } from './ui';
import { amount, parseAmount } from '@/lib/format';
import { address, explainVault, i128, putIn, read, takeOut } from '@/lib/market';
import { type Session, balanceOf, explain, useSession } from '@/lib/session';

/** Shares carry three more decimals than USDC, which guards the first deposit. */
const SHARE_DECIMALS = 10;
const ONE_SHARE = 10n ** BigInt(SHARE_DECIMALS);

interface Live {
  total: bigint;
  cash: bigint;
  share: bigint;
  positions: number;
}

/** What the vault holds now, read from the contract. */
function useVault(s: Session | undefined) {
  const [live, setLive] = useState<Live>();
  const [error, setError] = useState<string>();
  const reload = useCallback(async () => {
    const vault = s?.config.vault;
    if (!s || !vault) return;
    try {
      const [total, share, positions, cash] = await Promise.all([
        read<bigint>(s, vault, 'total_assets'),
        read<bigint>(s, vault, 'convert_to_assets', [i128(ONE_SHARE)]),
        read<unknown[]>(s, vault, 'positions'),
        balanceOf(s, s.config.tokens.USDC, vault),
      ]);
      setLive({ total, cash, share, positions: positions.length });
      setError(undefined);
    } catch (e) {
      setError(explain(e));
    }
  }, [s]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { live, error, reload };
}

export function VaultDesk() {
  const { session } = useSession();
  const { live, error, reload } = useVault(session);
  if (session && !session.config.vault) return null;
  const figures: [string, string][] = live
    ? [
        [`${amount(live.total)} USDC`, 'held: money on hand plus the advances still out'],
        [`${amount(live.cash)} USDC`, 'on hand, ready to finance'],
        [amount(live.share, 7, 4), 'USDC that one share pays out now'],
        [
          String(live.positions),
          live.positions === 1 ? 'invoice financed and not yet settled' : 'invoices financed and not yet settled',
        ],
      ]
    : [];
  return (
    <section className="wrap pt-20" aria-labelledby="try-vault">
      <h2 id="try-vault">Try the vault</h2>
      <p className="lead mt-4 max-w-[60ch] text-ink-2">
        These figures come from the vault on testnet as you read them. Put test USDC in, take it out, or offer it an
        invoice from the{' '}
        <Link className="link" href="/seller">
          seller desk
        </Link>
        .
      </p>
      {error && (
        <div className="mt-6">
          <Notice tone="bad">{error}</Notice>
        </div>
      )}
      <dl className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-4" aria-busy={!live}>
        {(live
          ? figures
          : [
              ['…', 'held'],
              ['…', 'on hand'],
              ['…', 'one share'],
              ['…', 'open invoices'],
            ]
        ).map(([v, l]) => (
          <div key={l} className="border-t-2 border-ink pt-4">
            <dt className="sr-only">{l}</dt>
            <dd>
              <span className="figure block text-[2rem] leading-none font-semibold">{v}</span>
              <span className="mt-3 block text-ink-2">{l}</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-6 max-w-[70ch] text-[0.95rem] text-ink-2">
        A share costs more than it pays back while invoices are open. Someone leaving gets the advances at cost; someone
        arriving also pays for what the buyers still owe. So nobody gains by stepping in just before a payment, and that
        difference stays with the people already in. The form shows it before you deposit.
      </p>
      <div className="mt-10">
        <WithAccount
          desk="factor"
          wantsMoney
          why="Your test USDC goes into the vault from this account, and your shares stay with it."
        >
          {(s, wallet, account) => (
            <Mine
              s={s}
              wallet={wallet}
              usdc={account.usdc}
              done={() => {
                account.refresh();
                void reload();
              }}
            />
          )}
        </WithAccount>
      </div>
    </section>
  );
}

function Mine({ s, wallet, usdc, done }: { s: Session; wallet: Wallet; usdc?: bigint; done: () => void }) {
  const vault = s.config.vault!;
  const task = useTask();
  const [shares, setShares] = useState<bigint>(0n);
  const [worth, setWorth] = useState<bigint>(0n);
  const [text, setText] = useState('5');
  const [message, setMessage] = useState<string>();
  const load = useCallback(async () => {
    const held = await read<bigint>(s, vault, 'balance', [address(wallet.address)]);
    setShares(held);
    setWorth(held > 0n ? await read<bigint>(s, vault, 'convert_to_assets', [i128(held)]) : 0n);
  }, [s, vault, wallet.address]);
  useEffect(() => {
    void load().catch(() => undefined);
  }, [load]);
  /** The step went through, whatever the next reading says. The server that is asked may be a ledger behind, so it is asked twice. */
  const changed = (what: string) => {
    setMessage(what);
    done();
    for (const wait of [0, 6_000]) setTimeout(() => void load().catch(() => undefined), wait);
  };
  const assets = parseAmount(text, 7);
  const [back, setBack] = useState<{ of: bigint; get: bigint }>();
  useEffect(() => {
    if (!assets) return;
    // Waits until the typing stops, then asks the contract both prices.
    const timer = setTimeout(
      () =>
        void (async () => {
          const got = await read<bigint>(s, vault, 'preview_deposit', [i128(assets)]);
          const get = await read<bigint>(s, vault, 'preview_redeem', [i128(got)]);
          // The contract rounds in favour of the vault, by less than anyone can see.
          setBack({ of: assets, get: assets - get < 100n ? assets : get });
        })().catch(() => setBack(undefined)),
      400,
    );
    return () => clearTimeout(timer);
  }, [s, vault, assets, shares]);
  return (
    <div className="sheet mt-6 grid gap-6 p-6 md:grid-cols-2 md:p-8">
      <div>
        <p className="head">Your shares</p>
        <p className="figure mt-1 text-[1.6rem] font-semibold">{amount(shares, SHARE_DECIMALS, 4)}</p>
        <p className="text-ink-2">worth {amount(worth)} USDC now</p>
        {message && (
          <div className="mt-4">
            <Notice tone="good">{message}</Notice>
          </div>
        )}
        {task.error && (
          <div className="mt-4">
            <Notice tone="bad">{task.error}</Notice>
          </div>
        )}
      </div>
      <div className="grid content-start gap-4">
        <FieldRow>
          <label className="field">
            <span>USDC to put in</span>
            <input
              className="input figure w-36!"
              inputMode="decimal"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <TaskButton
            task={task}
            name="deposit"
            busyText="Depositing…"
            disabled={!assets || (usdc !== undefined && assets > usdc)}
            onRun={async () => {
              const got = await putIn(s, wallet, vault, assets!, explainVault);
              changed(`In. You received ${amount(got, SHARE_DECIMALS, 4)} shares.`);
            }}
          >
            Deposit
          </TaskButton>
          <AmountHint text={text} decimals={7} most={usdc || undefined} />
        </FieldRow>
        {back && back.of === assets && (
          <p className="text-[0.95rem] text-ink-2" role="status">
            If you put in {amount(back.of)} USDC now, you could take out {amount(back.get)} USDC at once.
            {back.of - back.get > 100_000n && ' The rest is the price of arriving while invoices are open.'}
          </p>
        )}
        <TaskButton
          task={task}
          name="redeem"
          busyText="Taking it out…"
          className="btn btn-line w-fit"
          disabled={shares === 0n}
          onRun={async () => {
            const got = await takeOut(s, wallet, vault, shares, explainVault);
            changed(`Out. ${amount(got)} USDC went back to your account.`);
          }}
        >
          Take all of it out
        </TaskButton>
        <p className="text-[0.95rem] text-ink-2">
          The vault pays out only from money on hand. While invoices are lent out, a large withdrawal is refused rather
          than paid short.
        </p>
      </div>
    </div>
  );
}
