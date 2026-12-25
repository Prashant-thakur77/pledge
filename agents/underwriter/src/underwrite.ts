// Works through applications for an advance. It pays for each register check
// itself and never spends more than its owner allowed.
import { Asset, BASE_FEE, Keypair, Operation, TransactionBuilder, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { type Derived, type InvoiceRecord, type Receipt, type Registry, connect, toHex, utf8 } from '@pledge/sdk';
import { CallError, type Network, hostCall, keyWallet, postTo, send, simulate } from '@pledge/wallet';
import { x402Client } from '@x402/core/client';
import { decodePaymentResponseHeader, wrapFetchWithPayment } from '@x402/fetch';
import { createEd25519Signer } from '@x402/stellar';
import { ExactStellarScheme } from '@x402/stellar/exact/client';
import { type Application, type Decision, type Facts, type Rules, decide } from './decide.ts';

const USDC = 10_000_000;

export interface Options {
  /** Address of the PLEDGE service. */
  api: string;
  key: Keypair;
  /** The most it may pay for checks in one run, in USDC. */
  checkBudget: number;
  /** The most it may advance in one run, in USDC. Zero means that it only reports. */
  advanceBudget: number;
  rules: Rules;
}

export interface Outcome {
  application: Application;
  facts: Facts;
  decision: Decision;
  key?: string;
  /** The payment for the register check. */
  payment?: { hash: string; usdc: number; seconds: number };
  /** The transaction that took the invoice and paid the advance. */
  financed?: { hash: string; advance: number } | { refused: string };
}

interface Config {
  registry: string;
  rpc_url: string;
  passphrase: string;
  friendbot: string;
  usdc_issuer: string;
  tokens: { USDC: string };
  /** The payment passport, where deployed. */
  passport?: string;
}

/** Adds up what was spent and says no before the total passes the budget. */
export class Budget {
  spent = 0n;
  readonly limit: bigint;
  constructor(usdc: number) {
    this.limit = BigInt(Math.round(usdc * USDC));
  }
  take(amount: bigint): boolean {
    if (amount <= 0n || this.spent + amount > this.limit) return false;
    this.spent += amount;
    return true;
  }
}

export class Underwriter {
  readonly #o: Options;
  readonly #config: Config;
  readonly #net: Network;
  readonly #registry: Registry;
  readonly #checks: Budget;
  readonly #advances: Budget;
  readonly #payingFetch: typeof fetch;

  private constructor(o: Options, config: Config) {
    this.#o = o;
    this.#config = config;
    this.#net = { server: new rpc.Server(config.rpc_url), passphrase: config.passphrase };
    this.#registry = connect({
      contractId: config.registry,
      rpcUrl: config.rpc_url,
      networkPassphrase: config.passphrase,
    });
    this.#checks = new Budget(o.checkBudget);
    this.#advances = new Budget(o.advanceBudget);
    const payer = new x402Client()
      .register(
        'stellar:testnet',
        new ExactStellarScheme(createEd25519Signer(o.key.secret(), 'stellar:testnet'), { url: config.rpc_url }),
      )
      // Asked before anything is signed.
      .onBeforePaymentCreation(async ({ selectedRequirements: r }) => {
        if (this.#checks.take(BigInt(r.amount))) return undefined;
        return { abort: true, reason: `the budget of ${o.checkBudget} USDC for checks is used up` };
      });
    this.#payingFetch = wrapFetchWithPayment(fetch, payer) as typeof fetch;
  }

  static async start(o: Options): Promise<Underwriter> {
    const config = (await (await fetch(`${o.api}/api/config`)).json()) as Config;
    const agent = new Underwriter(o, config);
    await agent.#prepare();
    return agent;
  }

  get spent() {
    return { checks: Number(this.#checks.spent) / USDC, advances: Number(this.#advances.spent) / USDC };
  }

  /** Gives a new key an account and test USDC. */
  async #prepare(): Promise<void> {
    const { server, passphrase } = this.#net;
    const { friendbot, usdc_issuer } = this.#config;
    const asset = new Asset('USDC', usdc_issuer);
    const address = this.#o.key.publicKey();
    const account = await server.getAccount(address).catch(async () => {
      await fetch(`${friendbot}?addr=${address}`);
      return server.getAccount(address);
    });
    if (
      await server.getTrustline(address, asset).then(
        () => true,
        () => false,
      )
    )
      return;
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase })
      .addOperation(Operation.changeTrust({ asset }))
      .setTimeout(60)
      .build();
    tx.sign(this.#o.key);
    await server.pollTransaction((await server.sendTransaction(tx)).hash, { attempts: 30 });
    const gift = (await (
      await fetch(`${this.#o.api}/api/demo/fund`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ account: address }),
      })
    ).json()) as { success: boolean; hash: string; error?: string };
    if (!gift.success) throw new Error(`No test USDC: ${gift.error}`);
    await server.pollTransaction(gift.hash, { attempts: 30 });
  }

  #call = (fn: string, args: object) =>
    hostCall(this.#config.registry, fn, this.#registry.spec.funcArgsToScVals(fn, args));

  /** Asks the contract without sending anything. A refusal throws its reason. */
  async #read<T>(fn: string, args: object): Promise<T> {
    return scValToNative((await simulate(this.#net, this.#call(fn, args))).result!.retval) as T;
  }

  /** What the passport has counted for a buyer. Reading it costs nothing. */
  async #buyerRecord(buyerRef: Uint8Array): Promise<Facts['buyerRecord']> {
    const { passport } = this.#config;
    if (!passport) return undefined;
    const subject = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Buyer'), xdr.ScVal.scvBytes(Buffer.from(buyerRef))]);
    const h = scValToNative(
      (await simulate(this.#net, hostCall(passport, 'history', [subject]))).result!.retval,
    ) as Record<string, number>;
    return {
      financed: h.financed!,
      paid_by_due: h.paid_by_due!,
      overdue: h.overdue!,
      late_now: h.late_now ?? 0,
      paid_late: h.paid_late!,
      disputed: h.disputed!,
    };
  }

  async run(a: Application): Promise<Outcome> {
    const facts: Facts = {};
    const done = (more: Partial<Outcome> = {}): Outcome => ({
      application: a,
      facts,
      decision: decide(a, facts, this.#o.rules),
      ...more,
    });

    // 1. Is the document genuine, and does it belong to the applicant?
    let derived: Derived;
    try {
      derived = await this.#read('inspect', {
        seller: a.seller,
        evidence: { tag: 'IndiaQr', values: [utf8(a.document)] },
      });
      if (derived.seller_ref)
        facts.sellerMatches =
          (await this.#read('binding', { jurisdiction: derived.jurisdiction, id: derived.seller_ref })) === a.seller;
    } catch (e) {
      // Only the contract can refuse a document. A network that does not answer refuses nothing.
      facts[e instanceof CallError ? 'documentRefused' : 'unread'] = reason(e);
      return done();
    }
    if (facts.sellerMatches === false) return done();

    // 2. Has someone else taken it? This answer costs money.
    const key = toHex(derived.key);
    const started = Date.now();
    const before = this.#checks.spent;
    let payment: Outcome['payment'];
    try {
      const response = await this.#payingFetch(`${this.#o.api}/v1/check/${key}`);
      const receipt = response.headers.get('PAYMENT-RESPONSE');
      if (!response.ok || !receipt) throw new Error(`the service answered ${response.status}`);
      facts.check = (await response.json()) as NonNullable<Facts['check']>;
      const settled = decodePaymentResponseHeader(receipt);
      payment = {
        hash: settled.transaction,
        usdc: Number(this.#checks.spent - before) / USDC,
        seconds: (Date.now() - started) / 1000,
      };
    } catch (e) {
      facts.unpaid = reason(e);
      return done({ key });
    }

    // 3. How much may be advanced?
    const token = this.#config.tokens.USDC;
    if (facts.check.free) {
      try {
        facts.maxAdvance = Number(await this.#read<bigint>('quote_max_advance', { key: derived.key, token })) / USDC;
        const { due } = await this.#read<InvoiceRecord>('record', { key: derived.key });
        if (due) facts.dueInDays = (Number(due) * 1000 - Date.now()) / 86_400_000;
        facts.buyerRecord = await this.#buyerRecord(derived.buyer_ref);
      } catch (e) {
        facts.unread = reason(e);
      }
    }

    const outcome = done({ key, ...(payment && { payment }) });
    if (!outcome.decision.accept || this.#o.advanceBudget === 0) return outcome;

    // 4. Take it. The contract checks everything again in the same transaction.
    const advance = BigInt(Math.round(a.advance * USDC));
    if (!this.#advances.take(advance))
      return { ...outcome, financed: { refused: 'The budget for advances is used up.' } };
    try {
      const wallet = keyWallet(this.#o.key, this.#net.server, this.#net.passphrase);
      const func = this.#call('pledge', {
        factor: wallet.address,
        key: derived.key,
        advance,
        token,
        min_level: this.#o.rules.minLevel,
      });
      const sent = await send<Receipt>(this.#net, wallet, func, postTo(`${this.#o.api}/api/relay`));
      return { ...outcome, financed: { hash: sent.hash, advance: Number(sent.value.advance) / USDC } };
    } catch (e) {
      this.#advances.spent -= advance;
      return { ...outcome, financed: { refused: reason(e) } };
    }
  }
}

const reason = (e: unknown) => (e instanceof Error ? e.message.split('\n')[0]! : String(e));
