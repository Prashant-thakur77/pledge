// Pays a debt, and finds out what became of a payment whose answer got lost.
import { fromHex } from '@pledge/sdk';
import { CallError, type Submit, type Wallet } from '@pledge/wallet';
import { amount } from './format';
import { pause, paymentBy } from './recover';
import { type Session, act, refusedBy, relay } from './session';

export interface Paid {
  text: string;
  hash: string;
  /** Whether it was the last one, so that the invoice is closed. */
  closed: boolean;
  /** What had been paid on the invoice before it. */
  before: bigint;
}

/** How long a payment may still enter the ledger, in milliseconds. */
const PATIENCE = 130_000;
const TO = 'to the owner of the invoice.';

/**
 * What one account pays on one invoice. The contract would take a part payment a second time, so nothing new is signed
 * before it is known what became of the last one.
 */
export class Payments {
  /** The last payment, if no answer came: when it was sent, what had been paid before it, and what was signed. */
  private unsure?: { at: number; before: bigint; units: bigint; signed: Parameters<Submit>[0] };

  constructor(
    private s: Session,
    private wallet: Wallet,
    private key: string,
  ) {}

  /** Pays `units`, or sends nothing if the last payment turns out to have gone through. */
  async pay(units: bigint, token: string | null, coin: string): Promise<Paid> {
    const last = await this.followUp(units, coin);
    if (last) return last;
    const { s, wallet, key } = this;
    const { paid: before, owed } = await this.record();
    let signed: Parameters<Submit>[0] | undefined;
    const submit: Submit = async (body) => {
      signed = body;
      const answer = await relay(body);
      if (answer.unsent) signed = undefined;
      return answer;
    };
    try {
      const args = { payer: wallet.address, key: fromHex(key), amount: units, token };
      const { value, hash } = await act<bigint>(s, wallet, 'pay', args, submit);
      return { text: `Paid ${amount(value)} ${coin} ${TO}`, hash, closed: before + value >= owed, before };
    } catch (e) {
      if (signed && !refusedBy(e)) this.unsure = { at: Date.now(), before, units, signed };
      // Said of the invoice's owner. The payer here has just been made able to hold it.
      if (e instanceof CallError && /cannot hold the token/.test(e.message))
        throw new CallError(
          `The invoice’s holder has an account that cannot receive ${coin} at the moment. Nothing was sent.`,
          undefined,
          true,
        );
      throw e;
    }
  }

  /**
   * What became of the last payment, if no answer came. For the same amount its approval is sent again: the ledger takes
   * an approval only once. For another amount it has to be too old to go through, which takes two minutes.
   */
  private async followUp(units: bigint, coin: string): Promise<Paid | undefined> {
    const last = this.unsure;
    if (!last) return undefined;
    const wait = () =>
      new Error('Your last payment may still go through. Nothing new was sent. Press again in a minute.');
    const same = last.units === units;
    let own = await this.arrived(last.before, same ? 1 : 3);
    let sent = false;
    if (!own && same) {
      const answer = await relay(last.signed);
      const through = answer.success || answer.earlier;
      if (through) own = await this.arrived(last.before, 8);
      sent = answer.success;
      // Only a refusal ends it. Anything else may have reached the ledger all the same.
      if (!own && (through || (!answer.refused && answer.code === undefined))) throw wait();
    } else if (!own && Date.now() < last.at + PATIENCE) throw wait();
    this.unsure = undefined;
    if (!own) return undefined;
    const paid = `${amount(own.value)} ${coin} ${TO}`;
    return {
      ...own,
      text: sent ? `Paid ${paid}` : `Your last payment had gone through: ${paid} Nothing more was sent now.`,
      before: last.before,
    };
  }

  /** This account's own payment since `before` had been paid, once the ledger shows it. */
  private async arrived(before: bigint, tries: number) {
    for (let i = 0; i < tries; i++) {
      if (i) await pause(2_000);
      const { paid, owed } = await this.record();
      if (paid <= before) continue;
      const own = await paymentBy(this.key, this.wallet.address, before, paid);
      return own && { ...own, closed: paid >= owed };
    }
    return undefined;
  }

  private record = async () => (await this.s.registry.record({ key: fromHex(this.key) })).result!;
}
