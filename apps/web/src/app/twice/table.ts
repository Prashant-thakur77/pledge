// The network side of /twice: one seller, one buyer, and four copies of the example
// lending contract. Two keep only their own list, two also use the register.
import { Status, parseIndiaQr, toHex, utf8, type IndiaInvoice } from '@pledge/sdk';
import { CallError, type Wallet, hostCall } from '@pledge/wallet';
import { amount, thousandths } from '@/lib/format';
import { address, bytes32, call, explainLender, i128, read, rehearse } from '@/lib/market';
import {
  type Refusal,
  type Rehearsal,
  callRegister,
  inTwoMonths,
  linkSeller,
  player,
  refuseInPublic,
  testInvoice,
} from '@/lib/play';
import { earlier, onceMore, patiently, pause } from '@/lib/recover';
import { type Session, balanceOf } from '@/lib/session';

export type Round = 'alone' | 'shared';
export type Spot = `${Round}-${0 | 1}`;
export type Lenders = NonNullable<Session['config']['lenders']>;
export interface Sale {
  paid?: bigint;
  hash?: string;
  refusal?: Refusal;
}
export interface Paper {
  document: string;
  invoice: IndiaInvoice;
}
/** Who gets what when the buyer pays. */
export interface Share {
  fee: bigint;
  rest: bigint;
  owed: bigint;
  hash: string;
}

export const NAMES = ['App A', 'App B'] as const;
export const SPOTS: Spot[] = ['alone-0', 'alone-1', 'shared-0', 'shared-1'];
/** Three decimals, so that what the two apps paid adds up as written. */
export const usdc = (n: bigint) => amount(thousandths(n), 7, 3);

export class Table {
  private seller?: Wallet;
  private buyer?: Promise<Wallet>;
  private papers: Paper[] = [];
  /** The invoice of the second round is registered while the first one is played, and the buyer's account opened during the second. */
  private second?: Promise<unknown>;
  /** App B's purchase in round two, tried out while the invoice was still free. It is what a call on the ledger needs to know. */
  private rehearsal?: Promise<Rehearsal | undefined>;

  /** `session` gives the session of the moment: it is a new one each time an account opens, and the game goes on. */
  constructor(
    private session: () => Session,
    private lenders: Lenders,
  ) {}

  private get s(): Session {
    return this.session();
  }

  app(spot: Spot): string {
    return this.lenders[spot.slice(0, -2) as Round][Number(spot.slice(-1))]!;
  }

  /** What each app has now. An app that did not answer is left out. */
  async tills(): Promise<Partial<Record<Spot, bigint>>> {
    const { s } = this;
    const found = await Promise.all(
      SPOTS.map((spot) =>
        balanceOf(s, s.config.tokens.USDC, this.app(spot)).then(
          (n) => [spot, n] as const,
          () => undefined,
        ),
      ),
    );
    return Object.fromEntries(found.filter((f) => f !== undefined));
  }

  /** What App B of round one, which always pays second, has paid for invoices that App A had. */
  lost(): Promise<{ deals: number; advanced: bigint }> {
    return read(this.s, this.lenders.alone[1], 'book');
  }

  /** Makes two invoices of one amount and registers the first. `done` hears how many of the four steps are over. */
  async prepare(done: (steps: number, papers: Paper[]) => void): Promise<void> {
    const made = await testInvoice(300 + Math.random() * 150);
    const papers = [made.document, made.twin].map((document) => ({ document, invoice: parseIndiaQr(document) }));
    this.papers = papers;
    done(1, papers);
    const me = (this.seller ??= await player(this.s, 'seller', false));
    done(2, papers);
    await linkSeller(this.s, me, made.identifier);
    done(3, papers);
    await this.register(me, papers[0]!);
    done(4, papers);
    this.readySecond(me);
  }

  async sell(spot: Spot): Promise<Sale & { proof?: Promise<Partial<Refusal> | undefined> }> {
    const { s } = this;
    const me = this.seller!;
    const shared = spot.startsWith('shared');
    const { key } = this.papers[shared ? 1 : 0]!.invoice;
    const offer = this.offer(me, key);
    if (spot === 'shared-0') await this.secondReady(me);
    if (spot === 'shared-1') await this.untilTaken(key);
    // The app's own list says so if an earlier try went through without an answer.
    const bought = async (): Promise<{ value: bigint; hash?: string } | undefined> => {
      const deal = await read<{ advance: bigint } | undefined>(s, this.app(spot), 'deal', [bytes32(toHex(key))]);
      return deal && { value: deal.advance, hash: shared ? (await earlier(s, key, 'pledged'))?.hash : undefined };
    };
    try {
      const { value, hash } = await onceMore(102, bought, () =>
        patiently([20], () => call<bigint>(s, me, this.app(spot), 'sell', offer, explainLender)),
      );
      return { paid: value, hash };
    } catch (e) {
      if (!(spot === 'shared-1' && e instanceof CallError && e.code === 2)) throw e;
      return {
        refusal: { message: e.message },
        proof: refuseInPublic(s, me, hostCall(this.app(spot), 'sell', offer), await this.rehearsal),
      };
    }
  }

  /** The buyer pays App A, whose advance was `advance`. */
  async pay(advance: bigint): Promise<Share> {
    const { s } = this;
    const payer = await this.openBuyer();
    const { key } = this.papers[1]!.invoice;
    const app = this.app('shared-0');
    const id = bytes32(toHex(key));
    /** Nothing is owed any more. An earlier try of this payer shared the money out too. Anyone else pays at the register, and then the app still has the seller's part. */
    const paid = async () => {
      const deal = await read<{ open: boolean } | undefined>(s, app, 'deal', [id]);
      return deal?.open ? call<bigint>(s, payer, app, 'settle', [id], explainLender) : earlier<bigint>(s, key, 'paid');
    };
    const { value: rest, hash } = await onceMore(17, paid, () =>
      patiently([17], () => call<bigint>(s, payer, app, 'pay', [address(payer.address), id], explainLender)),
    );
    const { owed } = (await s.registry.record({ key })).result!;
    const fee = owed - advance - rest;
    if (fee < 0n)
      throw new Error(
        'Somebody else paid this invoice. Its record shows the payment. Start again to play it yourself.',
      );
    return { owed, rest, fee, hash };
  }

  /** Another game with the same seller: new invoices and a new buyer. */
  clear(): void {
    this.papers = [];
    this.second = undefined;
    this.rehearsal = undefined;
    this.buyer = undefined;
  }

  private offer(me: Wallet, key: Uint8Array) {
    return [address(me.address), bytes32(toHex(key)), i128(1n)];
  }

  private register(me: Wallet, { document, invoice }: Paper) {
    const evidence = { tag: 'IndiaQr', values: [utf8(document)] };
    return onceMore(
      1,
      () => earlier<Uint8Array>(this.s, invoice.key, 'registered'),
      () =>
        callRegister<Uint8Array>(this.s, me, 'register', { seller: me.address, evidence, due: inTwoMonths() }, [18]),
    );
  }

  private readySecond(me: Wallet): void {
    const paper = this.papers[1]!;
    const registered = (this.second = this.register(me, paper));
    const offer = this.offer(me, paper.invoice.key);
    // Whoever plays the second round finds out there if the registration failed.
    this.rehearsal = registered
      .then(() => patiently([20], () => rehearse(this.s, me, this.app('shared-1'), 'sell', offer, explainLender)))
      .catch(() => undefined);
  }

  private async secondReady(me: Wallet): Promise<void> {
    this.openBuyer().catch(() => undefined);
    await this.second?.catch(() => {
      this.readySecond(me);
      return this.second;
    });
    await this.rehearsal;
  }

  /** One server may still show the invoice as free. The refusal must come from the register, not from a race. */
  private async untilTaken(key: Uint8Array): Promise<void> {
    for (let i = 0; i < 8; i++) {
      if ((await this.s.registry.record({ key })).result?.status === Status.Pledged) return;
      await pause(1000);
    }
  }

  private openBuyer(): Promise<Wallet> {
    return (this.buyer ??= player(this.s, 'buyer', true).catch((e: unknown) => {
      this.buyer = undefined;
      throw e;
    }));
  }
}
