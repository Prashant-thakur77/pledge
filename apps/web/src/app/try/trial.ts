// What each step of the trial does: one invoice from its registration to its payment, with every part
// played by a throwaway key. The page beside this file only shows it.
import { type IndiaInvoice, Level, Status, parseIndiaQr, toHex, utf8 } from '@pledge/sdk';
import { CallError, type Wallet, keyWallet, simulate } from '@pledge/wallet';
import { Keypair } from '@stellar/stellar-sdk';
import { useCallback, useRef, useState } from 'react';
import { useSteps } from '@/components/steps';
import type { InvoiceRecord, Receipt } from '@/lib/contract';
import { amount, atMost, money } from '@/lib/format';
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
import { quoteOf } from '@/lib/quote';
import { earlier, onceMore, pause, saleTo } from '@/lib/recover';
import { type Session, act, balanceOf, createTestKey, ready, registryCall } from '@/lib/session';

export type Part = 'register' | 'finance' | 'again' | 'pay';
/** What each of the three has, once their accounts are open. */
export interface Balances {
  seller?: bigint;
  factor?: bigint;
  buyer?: bigint;
}

export function useTrial(session?: Session) {
  const steps = useSteps<Part>();
  const { say, sent, did, step } = steps;
  const [paper, setPaper] = useState<IndiaInvoice>();
  const [record, setRecord] = useState<InvoiceRecord>();
  const [receipt, setReceipt] = useState<Receipt>();
  const [balances, setBalances] = useState<Balances>({});
  const [refusal, setRefusal] = useState<Refusal>();
  const cast = useRef<{
    seller?: Wallet;
    factor?: Promise<Wallet>;
    buyer?: Promise<Wallet>;
    rival?: Promise<Wallet | undefined>;
  }>({});
  /** Financier A's purchase, tried out while the invoice was still free. The refusal of Financier B needs it to reach the ledger. */
  const rehearsal = useRef<Rehearsal>(undefined);

  const countMoney = useCallback(async () => {
    const s = ready(session);
    const { seller, factor, buyer } = cast.current;
    const read = async (w?: Wallet | Promise<Wallet>) =>
      w ? balanceOf(s, s.config.tokens.USDC, (await w).address) : undefined;
    const [a, b, c] = await Promise.all([read(seller), read(factor), read(buyer)].map((p) => p.catch(() => undefined)));
    // What is known stays when one server does not answer.
    setBalances((now) => ({ seller: a ?? now.seller, factor: b ?? now.factor, buyer: c ?? now.buyer }));
  }, [session]);

  /** The record as the contract has it, once it shows `status`. */
  const reread = async (id: Uint8Array, status: number) => {
    const { registry } = ready(session);
    for (let i = 0; i < 8; i++) {
      const { result } = await registry.record({ key: id });
      if (result && (result.status === status || i === 7)) {
        setRecord(result as unknown as InvoiceRecord);
        break;
      }
      await pause(1000);
    }
    await countMoney();
    // The server that answered may be a ledger behind.
    void pause(6_000).then(countMoney);
  };

  // The other two accounts are opened while the seller registers, so that nobody waits for them later.
  const openOthers = () => {
    const s = ready(session);
    for (const desk of ['factor', 'buyer'] as const) {
      const opening = player(s, desk, true);
      opening.then(
        () => void countMoney(),
        () => {
          if (cast.current[desk] === opening) cast.current[desk] = undefined;
        },
      );
      cast.current[desk] = opening;
    }
    // The contract looks at the record before it looks at anyone's money, so Financier B needs none.
    cast.current.rival ??= createTestKey(s).catch(() => {
      cast.current.rival = undefined;
      return undefined;
    });
  };

  const register = step('register', async () => {
    const s = ready(session);
    openOthers();
    say('register', 'Making an invoice and signing it with the TEST key');
    const made = await testInvoice(500 + Math.random() * 400);
    const invoice = parseIndiaQr(made.document);
    setPaper(invoice);
    did('register', `The invoice is signed: number ${invoice.documentNumber}, ${money(invoice.face, 'INR')}`);

    say('register', 'Opening a throwaway account for the seller');
    const seller = (cast.current.seller ??= await player(s, 'seller', false));
    did('register', 'A throwaway account is open for the seller');
    void countMoney();

    say('register', 'Linking the seller’s made-up tax number to the account');
    const link = await linkSeller(s, seller, made.identifier);
    sent('register', 'Linked the seller’s made-up tax number to the account', link.hash);

    say('register', 'The contract is checking the signature');
    const added = await callRegister(
      s,
      seller,
      'register',
      {
        seller: seller.address,
        evidence: { tag: 'IndiaQr', values: [utf8(made.document)] },
        due: inTwoMonths(),
      },
      [18],
    );
    sent(
      'register',
      `Signature checked. ${money(invoice.face, 'INR')} registered, read from the signed document`,
      added.hash,
    );
    await reread(invoice.key, Status.Registered);

    say('register', 'Offering it to every financier');
    const token = s.config.tokens.USDC;
    const quote = await quoteOf(s, toHex(invoice.key));
    const offered = await callRegister(
      s,
      seller,
      'ask',
      {
        seller: seller.address,
        key: invoice.key,
        // Half a percent of room, because the exchange rate moves between now and the sale.
        ask: {
          token,
          min_advance: (quote * 995n) / 1000n,
          expires: BigInt(Math.floor(Date.now() / 1000) + 30 * 86_400),
          financier: undefined,
        },
      },
      [20],
    );
    sent('register', 'Offered to every financier', offered.hash);
  });

  const finance = step('finance', async () => {
    const s = ready(session);
    say('finance', 'Waiting for Financier A’s test money');
    if (!cast.current.factor) openOthers();
    const a = await cast.current.factor!;
    const token = s.config.tokens.USDC;
    const id = new Uint8Array(record!.key);
    say('finance', 'Locking the invoice and paying the seller');
    const advance = await quoteOf(s, toHex(id));
    const args = { factor: a.address, key: id, advance, token, min_level: Level.GovSigned };
    // A try whose answer got lost may have bought the invoice, and after that it is too late to rehearse.
    rehearsal.current ??= await simulate(s.net, registryCall(s, 'pledge', args), undefined, a.address).catch(
      () => undefined,
    );
    const { value, hash } = await onceMore(
      2,
      () => saleTo(s, id, a.address),
      () => callRegister<Receipt>(s, a, 'pledge', args, [20, 21]),
    );
    setReceipt(value);
    sent('finance', `${atMost(value.advance)} USDC went to the seller, and the record now names Financier A`, hash);
    await reread(id, Status.Pledged);
  });

  const again = step('again', async () => {
    const s = ready(session);
    say('again', 'Asking the contract to sell it once more');
    const b = (await cast.current.rival) ?? keyWallet(Keypair.random(), s.net.server, s.net.passphrase);
    const args = {
      factor: b.address,
      key: new Uint8Array(record!.key),
      advance: receipt!.advance,
      token: s.config.tokens.USDC,
      min_level: Level.GovSigned,
    };
    try {
      await act(s, b, 'pledge', args);
    } catch (e) {
      if (!(e instanceof CallError) || e.code !== 2) throw e;
      const refused: Refusal = { message: e.message };
      setRefusal(refused);
      void refuseInPublic(s, b, registryCall(s, 'pledge', args), rehearsal.current).then((proof) =>
        setRefusal((now) => (now === refused ? { ...now, ...proof } : now)),
      );
      return;
    }
    throw new Error('The contract accepted a second sale. That must never happen.');
  });

  const pay = step('pay', async () => {
    const s = ready(session);
    say('pay', 'Waiting for the buyer’s test money');
    if (!cast.current.buyer) openOthers();
    const buyer = await cast.current.buyer!;
    say('pay', 'Paying the invoice');
    const id = new Uint8Array(record!.key);
    const { value, hash } = await onceMore(
      17,
      () => earlier<bigint>(s, id, 'paid'),
      () =>
        callRegister<bigint>(
          s,
          buyer,
          'pay',
          { payer: buyer.address, key: id, amount: receipt!.owed, token: s.config.tokens.USDC },
          [17],
        ),
    );
    sent('pay', `${amount(value)} USDC went straight to Financier A, who holds the invoice`, hash);
    await reread(id, Status.Paid);
  });

  const restart = () => {
    steps.reset();
    setPaper(undefined);
    setRecord(undefined);
    setReceipt(undefined);
    setRefusal(undefined);
    rehearsal.current = undefined;
  };

  return { steps, paper, record, receipt, balances, refusal, register, finance, again, pay, restart };
}
