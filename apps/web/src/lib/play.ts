'use client';
// What the guided pages share: throwaway accounts for each part, a made-up invoice, and patience with a network server that is a ledger behind.
import { type ErrorCode, Jurisdiction, fromHex, identifierHash, toHex } from '@pledge/sdk';
import {
  CallError,
  type Sent,
  type Submit,
  type Wallet,
  postTo,
  refuseOnLedger,
  send,
  type simulate,
} from '@pledge/wallet';
import { scValToNative, type xdr } from '@stellar/stellar-sdk';
import type { Receipt } from './contract';
import { post } from './post';
import { type TimelineEvent, get } from './records';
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

/** Sends a call that an earlier try may have got through without an answer. The `refusal` it then meets is no failure if `through` finds its work on the ledger. */
export async function onceMore<T, D extends { value: T }>(
  refusal: number,
  through: () => Promise<D | undefined>,
  work: () => Promise<Sent<T>>,
): Promise<D | Sent<T>> {
  try {
    return await work();
  } catch (e) {
    const done = e instanceof CallError && e.code === refusal ? await through() : undefined;
    if (!done) throw e;
    return done;
  }
}

/** The call behind the last `event` in an invoice's history, with what the contract gave back. */
export async function earlier<T>(s: Session, key: Uint8Array, event: string): Promise<Sent<T> | undefined> {
  for (let tries = 0; tries < 8; tries++) {
    // The history can be a few seconds behind the ledger.
    if (tries) await pause(1000);
    try {
      const { events = [] } = await get<{ events?: TimelineEvent[] }>(`/api/records/${toHex(key)}`);
      const hash = events.filter((e) => e.type === event).at(-1)?.tx;
      const done = hash && (await s.net.server.getTransaction(hash));
      if (done && done.status === 'SUCCESS' && done.returnValue)
        return { hash, value: scValToNative(done.returnValue) as T };
    } catch {
      /* No answer yet. */
    }
  }
  return undefined;
}

/**
 * The payment that `payer` made on an invoice after `before` had been paid, or `undefined` if others paid all of it, up
 * to the `total` that the ledger shows now. Throws if the history does not reach that far yet: nobody can tell then.
 */
export async function paymentBy(
  key: string,
  payer: string,
  before: bigint,
  total: bigint,
): Promise<Sent<bigint> | undefined> {
  for (let tries = 0; tries < 8; tries++) {
    if (tries) await pause(1000);
    const { events = [] } = await get<{ events?: TimelineEvent[] }>(`/api/records/${key}`).catch(() => ({
      events: [],
    }));
    const since = events.filter((e) => e.type === 'paid' && BigInt(String(e.data.total_paid)) > before);
    const own = since.findLast((e) => e.data.payer === payer);
    if (own) return { hash: own.tx, value: BigInt(String(own.data.amount)) };
    if (since.some((e) => BigInt(String(e.data.total_paid)) >= total)) return undefined;
  }
  throw new Error(
    'Someone paid on this invoice just now, and the service has not said who yet. Press again in a minute.',
  );
}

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

/** The sale of this invoice to `owner`, if an earlier try got through without an answer. */
export async function saleTo(s: Session, key: Uint8Array, owner: string): Promise<Sent<Receipt> | undefined> {
  const sale = await earlier<Receipt>(s, key, 'pledged');
  return sale?.value.owner === owner ? sale : undefined;
}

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
