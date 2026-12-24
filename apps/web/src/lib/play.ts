'use client';
// What the two guided pages share: throwaway accounts for each part, and patience with a network server that is a ledger behind.
import type { ErrorCode } from '@pledge/sdk';
import { CallError, type Wallet } from '@pledge/wallet';
import { type Desk, type Session, balanceOf, createTestKey, giveTestMoney } from './session';

export const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The most a buyer can owe on an invoice made on these pages, with room for the exchange rate. */
const ENOUGH = 14_0000000n;

/** Does the work again while the answer is one of `late`: refusals that only mean that one server has not seen the last step yet. */
export async function patiently<T>(late: ErrorCode[], work: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await work();
    } catch (e) {
      if (tries === 5 || !(e instanceof CallError && late.includes(e.code as ErrorCode))) throw e;
      await pause(1200);
    }
  }
}

/** A throwaway account for one part, with test money if it needs some. A desk's own passkey or wallet is left alone. */
export async function player(s: Session, desk: Desk, needsMoney: boolean): Promise<Wallet> {
  const { USDC } = s.config.tokens;
  const mine = s.wallets[desk];
  if (mine?.kind === 'test') {
    if (!needsMoney || (await balanceOf(s, USDC, mine.address)) >= ENOUGH) return mine;
    if (await giveTestMoney(s, mine.address).then(() => true, () => false)) return mine;
  }
  const wallet = await createTestKey(s, mine ? undefined : desk);
  if (!mine) s.setWallet(desk, wallet);
  if (needsMoney) await giveTestMoney(s, wallet.address);
  return wallet;
}
