'use client';
import { useCallback, useState, type ReactNode } from 'react';
import { atMost } from '@/lib/format';
import {
  type Desk,
  type Session,
  balanceOf,
  connectBrowserWallet,
  createPasskey,
  createTestKey,
  keptTestKey,
  giveTestMoney,
  openPasskey,
  useSession,
} from '@/lib/session';
import { remembers } from '@/lib/keep';
import { readAgain, useUntilAnswered } from '@/lib/until';
import type { Wallet } from '@pledge/wallet';
import { Seal } from './seal';
import { Id, Notice, Spinner, TaskButton, useTask } from './ui';

const KINDS = { passkey: 'Passkey account', test: 'Test key in this browser', extension: 'Browser wallet' };

/** Shows the desk once an account is open, and ways to open one before that. */
export function WithAccount({
  desk,
  why,
  wantsMoney,
  steps,
  seal,
  children,
}: {
  desk: Desk;
  why: string;
  wantsMoney?: boolean;
  /** What happens on this page, in order; shown beside the account card until an account is open. */
  steps?: string[];
  seal?: string;
  children: (
    s: Session,
    wallet: Wallet,
    account: {
      /** Undefined until the network has answered: not knowing is not the same as having none. */ usdc?: bigint;
      refresh: () => void;
    },
  ) => ReactNode;
}) {
  const { session, error } = useSession();
  const task = useTask();
  const wallet = session?.wallets[desk];
  /** By account: a late answer about the one that was open before says nothing about this one. */
  const [balances, setBalances] = useState<Record<string, bigint>>({});
  const usdc = wallet && balances[wallet.address];
  const look = useCallback(
    async (account = wallet?.address) => {
      if (!session || !account) return;
      const held = await balanceOf(session, session.config.tokens.USDC, account);
      setBalances((all) => ({ ...all, [account]: held }));
    },
    [session, wallet],
  );
  useUntilAnswered(look, 5_000);
  const refresh = useCallback(() => readAgain(() => look()), [look]);

  if (error)
    return (
      <div className="wrap">
        <Notice tone="bad">{error}</Notice>
      </div>
    );
  if (!session)
    return (
      <div className="wrap flex items-center gap-2 text-ink-2">
        <Spinner />
        Connecting to the test network…
      </div>
    );

  const fund = (address: string) => async () => {
    try {
      await giveTestMoney(session, address);
    } catch (e) {
      // The money may have come all the same, for example when only the answer was lost.
      await look(address).catch(() => undefined);
      throw e;
    }
    await look(address);
  };
  if (!wallet) {
    const open =
      (work: () => Promise<Wallet | undefined>, isNew = true) =>
      async () => {
        const w = await work();
        if (!w) return;
        session.setWallet(desk, w);
        // A new account is of no use here without money. If this fails, the button below stays.
        if (wantsMoney && isNew) setTimeout(() => void task.run('fund', fund(w.address)), 0);
      };
    return (
      <section
        className="wrap grid gap-10 lg:grid-cols-[minmax(0,46rem)_1fr] lg:items-start"
        aria-labelledby="open-account"
      >
        <div className="sheet p-6 md:p-8">
          <h2 id="open-account" className="text-[1.5rem]!">
            Open a test account
          </h2>
          <p className="mt-2 max-w-[56ch] text-ink-2">{why} Fees are paid for you.</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <TaskButton
              task={task}
              name="create"
              busyText="Creating your account…"
              onRun={open(() => createPasskey(session, desk))}
            >
              Create a passkey account
            </TaskButton>
            <TaskButton
              task={task}
              name="test"
              busyText="Creating a test key…"
              className="btn btn-line"
              onRun={async () => {
                // Another tab may have opened one meanwhile, and that one has had its money.
                const other = keptTestKey(session, desk);
                await open(async () => other ?? createTestKey(session, desk), !other)();
              }}
            >
              Use a throwaway test key
            </TaskButton>
            {desk === 'factor' && (
              <TaskButton
                task={task}
                name="extension"
                busyText="Waiting for your wallet…"
                className="btn btn-line"
                onRun={open(() => connectBrowserWallet(session), false)}
              >
                Connect a Stellar wallet
              </TaskButton>
            )}
          </div>
          <p className="mt-5 max-w-[60ch] text-[0.95rem] text-ink-2">
            A passkey uses your fingerprint, face or device PIN. A test key needs nothing, and lives only in this
            browser.
            {!remembers() && ' This browser blocks storage, so it forgets either one when you close the page.'}
          </p>
          <TaskButton
            task={task}
            name="open"
            busyText="Waiting for your passkey…"
            className="link mt-3 min-h-11"
            onRun={open(() => openPasskey(session, desk), false)}
          >
            I already have a passkey here
          </TaskButton>
          {task.error && (
            <div className="mt-4">
              <Notice tone="bad">{task.error}</Notice>
            </div>
          )}
        </div>
        {steps && (
          <aside aria-labelledby="desk-steps" className="lg:pl-4">
            {seal && (
              <div className="mb-6 hidden lg:block">
                <Seal id={seal} size={132} engrave className="text-hundi" label={`Seal drawn from ${seal}`} />
              </div>
            )}
            <h2 id="desk-steps" className="tag !text-[0.78rem]">
              What happens here
            </h2>
            <ol className="mt-4 grid gap-0 border-t border-ink">
              {steps.map((step, i) => (
                <li key={step} className="grid grid-cols-[2rem_1fr] border-b border-rule py-3">
                  <span className="figure text-ink-2">{i + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </aside>
        )}
      </section>
    );
  }

  return (
    <>
      <div className="wrap">
        <div className="sheet flex flex-wrap items-center gap-x-8 gap-y-3 px-5 py-3">
          <p>
            <span className="head block">{KINDS[wallet.kind]}</span>
            <Id value={wallet.address} kind="address" />
          </p>
          <p>
            <span className="head block">Balance</span>
            <span className="figure font-bold">{usdc === undefined ? '…' : atMost(usdc)} USDC</span>
          </p>
          {wantsMoney && usdc !== undefined && usdc < 100_000_000n && !/test money once/.test(task.error ?? '') && (
            <TaskButton
              task={task}
              name="fund"
              busyText="Sending 25 test USDC…"
              className="btn btn-small"
              onRun={fund(wallet.address)}
            >
              Get 25 test USDC
            </TaskButton>
          )}
          <button
            type="button"
            className="link ml-auto min-h-11"
            onClick={() => {
              if (
                wallet.kind === 'test' &&
                !confirm('This browser forgets the test key, and nobody can reach the account without it. Go on?')
              )
                return;
              void session
                .passkeys(desk)
                .close()
                .catch(() => undefined);
              session.setWallet(desk, undefined);
              task.clear();
            }}
          >
            Use another account
          </button>
        </div>
        {task.error && (
          <div className="mt-3">
            <Notice tone="bad">{task.error}</Notice>
          </div>
        )}
      </div>
      {children(session, wallet, { usdc, refresh })}
    </>
  );
}
