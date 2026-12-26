'use client';
// What the guided pages share: throwaway accounts for each part, a made-up invoice, and refusals sent on purpose.
import { type ErrorCode, Jurisdiction, fromHex, identifierHash } from '@pledge/sdk';
import { type Sent, type Submit, type Wallet, postTo, refuseOnLedger, send, type simulate } from '@pledge/wallet';
import type { xdr } from '@stellar/stellar-sdk';
import { post } from './post';
import { patiently } from './recover';
import {
  type Desk,
  type Session,
  balanceOf,
  createTestKey,
  giveTestMoney,
  keptPasskey,
  keptTestKey,
  registryCall,
  relay,
} from './session';

/** The most a buyer can owe on an invoice made on these pages, with room for the exchange rate. */
const ENOUGH = 14_0000000n;

/** A throwaway account for one part, with test money if it needs some. A desk's own passkey or wallet is left alone. */
export async function player(s: Session, desk: Desk, needsMoney: boolean): Promise<Wallet> {
  const { USDC } = s.config.tokens;
  const passkey = keptPasskey(s, desk);
  const mine = s.wallets[desk] ?? (passkey ? undefined : keptTestKey(s, desk));
  if (mine && mine !== s.wallets[desk]) s.setWallet(desk, mine);
  if (mine?.kind === 'test') {
    if (!needsMoney || (await balanceOf(s, USDC, mine.address)) >= ENOUGH) return mine;
    if (
      await giveTestMoney(s, mine.address).then(
        () => true,
        () => false,
      )
    )
      return mine;
  }
  const taken = !!mine || passkey;
  const wallet = await createTestKey(s, taken ? undefined : desk);
  if (!taken) s.setWallet(desk, wallet);
  if (needsMoney) await giveTestMoney(s, wallet.address);
  return wallet;
}

/** Sends a call on the register. */
export const callRegister = <T>(
  s: Session,
  wallet: Wallet,
  fn: string,
  args: object,
  late: ErrorCode[] = [],
  submit: Submit = relay,
): Promise<Sent<T>> => patiently(late, () => send<T>(s.net, wallet, registryCall(s, fn, args), submit));

/**
 * A refusal the visitor met. The page then sends the refused call anyway, so that it fails on the ledger: `hash` once
 * it did, `sent` if nobody could tell whether it did, `over` if the call was never sent.
 */
export interface Refusal {
  message: string;
  hash?: string;
  sent?: string;
  over?: true;
}
export type Rehearsal = Awaited<ReturnType<typeof simulate>>;

/** Sends a call that the register refused because the invoice is taken, from the visitor's own test account. The refusal stands if this fails. */
export const refuseInPublic = async (
  s: Session,
  wallet: Wallet,
  func: xdr.HostFunction,
  rehearsal: Rehearsal | undefined,
): Promise<Partial<Refusal>> => {
  const done = rehearsal && (await refuseOnLedger(s.net, wallet, func, rehearsal, 2).catch(() => undefined));
  if (!done) return { over: true };
  return done.refused ? { hash: done.hash } : { sent: done.hash };
};

/** An Indian invoice signed with the TEST key, and a second one from the same seller. */
export function testInvoice(total: number): Promise<{ document: string; twin: string; identifier: string }> {
  return post('/api/demo/invoice', { country: 'IN', total: Math.round(total * 100) / 100 });
}

/** Links a made-up tax number to the seller's account, which the MOCK binder signs too. */
export const linkSeller = (s: Session, seller: Wallet, identifier: string): Promise<Sent<unknown>> =>
  callRegister(
    s,
    seller,
    'bind',
    {
      account: seller.address,
      jurisdiction: Jurisdiction.India,
      id: identifierHash(fromHex(s.config.id_salt), identifier),
    },
    [],
    postTo('/api/demo/bind', { identifier }),
  );

/** Two months from now, as the register writes a date. */
export const inTwoMonths = (): bigint => BigInt(Math.floor(Date.now() / 1000) + 60 * 86_400);
