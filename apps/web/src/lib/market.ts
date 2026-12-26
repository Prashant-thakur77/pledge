// Calls to the contracts built on the registry: the vault, the notes factory, each note, the cover pool and the example lending apps.
import { Address, nativeToScVal, scValToNative, type xdr } from '@stellar/stellar-sdk';
import { fromHex, meaningOf } from '@pledge/sdk';
import { type Meaning, type Sent, type Wallet, hostCall, send, simulate } from '@pledge/wallet';
import { lookFirst } from './recover';
import { type Session, relay } from './session';

export const address = (a: string) => Address.fromString(a).toScVal();
export const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });
export const bytes32 = (hex: string) => nativeToScVal(fromHex(hex));

const VAULT: Record<number, string> = {
  2: 'Enter an amount above zero.',
  3: 'The register has no such invoice.',
  4: 'Someone already financed this invoice, or it is disputed or closed.',
  5: 'The seller has not offered this invoice to the vault.',
  6: 'The offer is in another currency than the vault’s.',
  7: 'The vault takes only invoices with a government signature.',
  8: 'This vault does not take invoices signed with test keys.',
  9: 'The invoice falls due later than the vault allows.',
  10: 'The invoice is already due.',
  11: 'The advance is a larger share of the debt than the vault allows.',
  12: 'One seller may hold only a set share of the vault, and this advance is above it.',
  13: 'The vault holds as many invoices as it can value.',
  14: 'The vault does not have that much money on hand right now. Some of it is lent out.',
  15: 'The invoice is still open.',
  16: 'The vault holds no position in this invoice.',
  17: 'That deposit is too small to buy a share.',
  18: 'You do not hold that many shares.',
  19: 'The advance is below the smallest amount the vault lends. That amount goes up when the vault already holds many invoices.',
  20: 'The advance is too small a share of what is owed for the vault.',
  21: 'The price of a share moved while you confirmed. Look again and retry.',
};
const NOTES: Record<number, string> = {
  1: 'The register has no such invoice.',
  2: 'Only the financier who holds the invoice can split it into notes.',
  3: 'The invoice is not financed and open.',
  4: 'This invoice already has notes.',
};
const NOTE: Record<number, string> = {
  1: 'Notes pay out once the invoice is paid or closed, or 30 days after it falls due. The last note stays until the invoice is closed, so that late money still has an owner.',
  2: 'Enter an amount above zero.',
  3: 'You do not hold that many notes.',
  4: 'No money has come in for this invoice, so there is nothing to pay out.',
  100: 'Enter an amount above zero.',
  101: 'You do not hold that many notes.',
};
const COVER: Record<number, string> = {
  2: 'Enter an amount above zero.',
  3: 'The register has no such invoice.',
  4: 'Only an open, financed invoice can be insured or claimed.',
  5: 'Only the financier who holds the invoice can insure it or claim.',
  6: 'The pool insures USDC invoices only.',
  7: 'The invoice is due, or falls due too soon to be insured.',
  8: 'The invoice falls due later than the pool insures.',
  9: 'This invoice is already insured.',
  10: 'The price moved since you looked. Look again and confirm.',
  11: 'The pool has set aside all it can for claims. Try again when other cover ends.',
  12: 'This invoice has no open cover.',
  13: 'A claim opens once the due date and the waiting time have passed.',
  14: 'The invoice is still open, so its cover cannot end yet.',
  15: 'The pool does not have that much money free right now.',
  16: 'That deposit is too small to buy a share.',
  17: 'You do not hold that many shares.',
  18: 'The pool insures only invoices with a government signature.',
  19: 'This pool does not insure invoices signed with test keys.',
  20: 'The pool risks only a set amount on one buyer or one seller, and on all buyers nobody can look up. This invoice would pass it.',
  21: 'The pool holds as much open cover as it can value. Try again when some of it ends.',
  22: 'The advance has already come back, so there is nothing left to insure or claim.',
  23: 'The advance is below the smallest amount the pool insures. That amount goes up when the pool already has many open covers.',
  24: 'This buyer has a financed invoice that is overdue and that nobody has seen paid, so the pool sells no cover on it.',
  25: 'The advance is too small a share of what is owed for the pool.',
};

const LENDER: Record<number, string> = {
  102: 'This app has already bought the invoice. It is on the app’s own list.',
  103: 'The register has no such invoice.',
  104: 'The app buys only from the seller named in an invoice that a government signed.',
  105: 'The advance would be larger than this app allows.',
  106: 'The app holds no open deal on this invoice.',
  107: 'The buyer has not paid this app in full.',
  108: 'The invoice is already due.',
  109: 'The app would pay less than you accept.',
};

const meaning =
  (labels: Record<number, string>): Meaning =>
  (code) =>
    labels[code] ? { message: labels[code] } : undefined;
export const explainVault = meaning(VAULT);
export const explainNotes = meaning(NOTES);
export const explainNote = meaning(NOTE);
export const explainCover = meaning(COVER);
/** Its codes start at 101, so that they never look like the register's. A missing invoice gets the register's code: it may only be too new for the server that was asked. */
export const explainLender: Meaning = (code) => {
  const why = meaning(LENDER)(code);
  return why && { ...why, code: code === 103 ? 20 : code };
};

/** Has `wallet` approve a call on `contract`; the site pays the fee. The register behind it may refuse too, in its own words. */
export const call = <T>(
  s: Session,
  wallet: Wallet,
  contract: string,
  fn: string,
  args: xdr.ScVal[],
  known: Meaning,
): Promise<Sent<T>> =>
  send<T>(s.net, wallet, hostCall(contract, fn, args), relay, { [s.config.registry]: meaningOf, [contract]: known });

/** What such a call would do if `wallet` itself sent it. Nothing is sent. */
export const rehearse = (s: Session, wallet: Wallet, contract: string, fn: string, args: xdr.ScVal[], known: Meaning) =>
  simulate(s.net, hostCall(contract, fn, args), { [s.config.registry]: meaningOf, [contract]: known }, wallet.address);

/** A contract's answer to a question, without sending anything. With `known`, a refusal reads in that contract's words. */
export async function read<T>(
  s: Pick<Session, 'net'>,
  contract: string,
  fn: string,
  args: xdr.ScVal[] = [],
  known?: Meaning,
): Promise<T> {
  const sim = await simulate(s.net, hostCall(contract, fn, args), known && { [contract]: known });
  return scValToNative(sim.result!.retval) as T;
}

/** 1% less than a preview promised: the least to accept, since the price of a share moves while a premium is earned or an invoice falls due. */
const nearly = (n: bigint) => n - n / 100n;

/** Puts `assets` into a pool that gives shares for them, and returns the shares. */
export async function putIn(s: Session, wallet: Wallet, pool: string, assets: bigint, known: Meaning): Promise<bigint> {
  const me = address(wallet.address);
  const shares = await read<bigint>(s, pool, 'preview_deposit', [i128(assets)], known);
  return (
    await lookFirst(call<bigint>(s, wallet, pool, 'deposit', [me, i128(assets), me, i128(nearly(shares))], known))
  ).value;
}

/** Gives `shares` back to their pool, and returns what it paid. */
export async function takeOut(
  s: Session,
  wallet: Wallet,
  pool: string,
  shares: bigint,
  known: Meaning,
): Promise<bigint> {
  const me = address(wallet.address);
  const assets = await read<bigint>(s, pool, 'preview_redeem', [i128(shares)], known);
  return (await call<bigint>(s, wallet, pool, 'redeem', [i128(shares), me, me, i128(nearly(assets))], known)).value;
}
