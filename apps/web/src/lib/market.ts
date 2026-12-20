// Calls to the contracts built on the registry: the vault, the notes factory, each note and the cover pool.
import { Address, nativeToScVal, scValToNative, type xdr } from '@stellar/stellar-sdk';
import { fromHex } from '@pledge/sdk';
import { type Explainer, type Sent, type Wallet, hostCall, send, simulate } from '@pledge/wallet';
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
};
const NOTES: Record<number, string> = {
  1: 'The register has no such invoice.',
  2: 'Only the financier who holds the invoice can split it into notes.',
  3: 'The invoice is not financed and open.',
  4: 'This invoice already has notes.',
};
const NOTE: Record<number, string> = {
  1: 'Notes pay out once the invoice is paid or closed, or 30 days after it falls due. Until then the contract refuses.',
  2: 'Enter an amount above zero.',
  3: 'You do not hold that many notes.',
};
const COVER: Record<number, string> = {
  2: 'Enter an amount above zero.',
  3: 'The register has no such invoice.',
  4: 'Only an open, financed invoice can be insured or claimed.',
  5: 'Only the financier who holds the invoice can insure it or claim.',
  6: 'The pool insures USDC invoices only.',
  7: 'The invoice is already due, so it can no longer be insured.',
  8: 'The invoice falls due later than the pool insures.',
  9: 'This invoice is already insured.',
  10: 'The price went up since you looked. Look again and confirm.',
  11: 'The pool has set aside all it can for claims. Try again when other cover ends.',
  12: 'This invoice has no open cover.',
  13: 'A claim opens once the due date and the waiting time have passed.',
  14: 'The invoice is still open, so its cover cannot end yet.',
  15: 'The pool does not have that much money free right now.',
  16: 'That deposit is too small to buy a share.',
  17: 'You do not hold that many shares.',
};

/** Reads a contract's refusal code with the meaning it has in that contract. Token errors keep their own wording. */
const explainer = (labels: Record<number, string>): Explainer => (error) => {
  if (/balance|trustline/i.test(error)) return undefined;
  const code = Number(/Error\(Contract, #(\d+)\)/.exec(error)?.[1]);
  return labels[code] ? { message: labels[code] } : undefined;
};
export const explainVault = explainer(VAULT);
export const explainNotes = explainer(NOTES);
export const explainNote = explainer(NOTE);
export const explainCover = explainer(COVER);

/** Has `wallet` approve a call on `contract`; the site pays the fee. */
export const call = <T>(s: Session, wallet: Wallet, contract: string, fn: string, args: xdr.ScVal[], known: Explainer): Promise<Sent<T>> =>
  send<T>(s.net, wallet, hostCall(contract, fn, args), relay, known);

/** A contract's answer to a question, without sending anything. */
export async function read<T>(s: Session, contract: string, fn: string, args: xdr.ScVal[] = []): Promise<T> {
  const sim = await simulate(s.net, hostCall(contract, fn, args));
  return scValToNative(sim.result!.retval) as T;
}
