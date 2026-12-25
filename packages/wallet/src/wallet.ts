import {
  Account,
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { meaningOf, refusalOf, tokenMeaning } from '@pledge/sdk';

/** Anyone who can approve a contract call. Nobody here pays network fees. */
export interface Wallet {
  address: string;
  kind: 'passkey' | 'test' | 'extension';
  approve(entry: xdr.SorobanAuthorizationEntry): Promise<xdr.SorobanAuthorizationEntry>;
  /** Signs a classic transaction. Passkey accounts have none. */
  signTx?(tx: string): Promise<string>;
}

export class CallError extends Error {
  override name = 'CallError';
  /** Set when the registry refused, or a contract whose refusals the caller explains with a code. */
  readonly code: number | undefined;
  /** True if a contract said no. A service or a network that did not answer has refused nothing. */
  readonly refused: boolean;
  constructor(message: string, code?: number, refused = code !== undefined) {
    super(message);
    this.code = code;
    this.refused = refused;
  }
}

/** Asks again when no answer comes back, because a connection can drop for a moment. Only for questions: a lost answer does not say whether something was done. */
export async function askAgain<T>(ask: () => Promise<T>, tries = 3): Promise<T> {
  for (let left = tries - 1; ; left--) {
    try {
      return await ask();
    } catch (e) {
      const { status, response } = (e ?? {}) as { status?: number; response?: { status?: number } };
      const said = status ?? response?.status;
      // A server that said no will say it again. One that was busy or broken may not.
      if (!left || (said !== undefined && said < 500 && said !== 429)) throw e;
      await new Promise((done) => setTimeout(done, 800));
    }
  }
}

/** Makes a server's reads survive a dropped connection. A transaction is sent to it once: a lost answer does not say whether it went through. */
export function steady(server: rpc.Server): rpc.Server {
  const http = server.httpClient;
  const post = http.post.bind(http);
  http.post = ((url: string, data?: { method?: string }, config?: object) =>
    askAgain(() => post(url, data, config), data?.method === 'sendTransaction' ? 1 : 3)) as typeof http.post;
  return server;
}

/** Simulations need a source account, but not an existing one. */
const NOBODY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

/** Who must sign an entry, unless it is the transaction's own source. */
export function signerOf(entry: xdr.SorobanAuthorizationEntry): string | undefined {
  const c = entry.credentials;
  const named =
    c.type === 'sorobanCredentialsAddress'
      ? c.address
      : c.type === 'sorobanCredentialsAddressV2'
        ? c.addressV2
        : c.type === 'sorobanCredentialsAddressWithDelegates'
          ? c.addressWithDelegates.addressCredentials
          : undefined;
  return named && Address.fromScAddress(named.address).toString();
}

export const keyWallet = (key: Keypair, server: rpc.Server, passphrase: string): Wallet => ({
  address: key.publicKey(),
  kind: 'test',
  approve: async (entry) => authorizeEntry(entry, key, (await server.getHealth()).latestLedger + 120, passphrase),
  signTx: async (tx) => {
    const t = TransactionBuilder.fromXDR(tx, passphrase);
    t.sign(key);
    return t.toXDR();
  },
});

export interface Network {
  server: rpc.Server;
  passphrase: string;
}

export const hostCall = (contract: string, fn: string, args: xdr.ScVal[]): xdr.HostFunction =>
  xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(contract).toScAddress(),
      functionName: fn,
      args,
    }),
  );

/** What a contract's error codes mean: a sentence, and the code if the contract is the registry. */
export type Meaning = (code: number) => { message: string; code?: number } | undefined;
/** The meanings for each contract that a call may reach, by address. */
export type Meanings = { [contract: string]: Meaning };

/** Runs a call without sending it, as if `payer` sent it. Without `meanings`, the called contract is read as the registry. */
export async function simulate(net: Network, func: xdr.HostFunction, meanings?: Meanings, payer = NOBODY) {
  const tx = new TransactionBuilder(new Account(payer, '0'), { fee: BASE_FEE, networkPassphrase: net.passphrase })
    .addOperation(Operation.invokeHostFunction({ func, auth: [] }))
    .setTimeout(60)
    .build();
  const sim = await net.server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    const refusal = refusalOf(sim);
    if (!refusal) throw new CallError(explain(sim.error), undefined, true);
    const called =
      func.type === 'hostFunctionTypeInvokeContract'
        ? Address.fromScAddress(func.invokeContract.contractAddress).toString()
        : '';
    const by = refusal.contract ?? called;
    const why = (meanings ?? { [called]: meaningOf })[by]?.(refusal.code);
    if (why) throw new CallError(why.message, why.code, true);
    throw new CallError(
      (by !== called && tokenMeaning(refusal.code)) || `The contract refused this call with its error ${refusal.code}.`,
      undefined,
      true,
    );
  }
  return sim;
}

function explain(error: string): string {
  if (/Error\(Auth,/.test(error)) return 'The account did not approve this call.';
  return error.split('\n')[0]!.slice(0, 200);
}

export interface Sent<T> {
  hash: string;
  value: T;
}

/** Posts a prepared call to an address that pays for it. */
export type Submit = (body: {
  func: string;
  auth: string[];
}) => Promise<{ success: boolean; hash?: string; error?: string; code?: number }>;

export const postTo =
  (url: string, extra: object = {}): Submit =>
  async (body) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, ...extra }),
    });
    return (await response.json()) as Awaited<ReturnType<Submit>>;
  };

/** How long a call may still enter a ledger, in seconds: the relay gives each transaction two minutes. */
const PATIENCE = 130;

/** Waits until the ledger has a call. Giving up sooner would make people send it a second time while the first can still go through. */
async function confirmed(server: rpc.Server, hash: string) {
  const end = Date.now() + PATIENCE * 1_000;
  for (;;) {
    // A server that does not answer has not said no.
    const found = await server.getTransaction(hash).catch(() => undefined);
    if (found && found.status !== 'NOT_FOUND') return found;
    if (Date.now() > end) throw new CallError('The network has not confirmed this call yet. It may still go through.');
    await new Promise((done) => setTimeout(done, 1_000));
  }
}

/**
 * Simulates a call, lets `wallet` approve its part, has `submit` pay for it and
 * waits until the ledger has it. A refused call throws before anyone signs.
 */
export async function send<T>(
  net: Network,
  wallet: Wallet,
  func: xdr.HostFunction,
  submit: Submit,
  meanings?: Meanings,
): Promise<Sent<T>> {
  const sim = await simulate(net, func, meanings);
  const auth = await Promise.all(
    (sim.result?.auth ?? []).map((entry) => (signerOf(entry) === wallet.address ? wallet.approve(entry) : entry)),
  );
  const answer = await submit({ func: func.toXdr('base64'), auth: auth.map((a) => a.toXdr('base64')) });
  if (!answer.success || !answer.hash) {
    throw new CallError(answer.error ?? 'The call was not accepted.', answer.code);
  }
  const done = await confirmed(net.server, answer.hash);
  if (done.status !== 'SUCCESS') throw new CallError(`The network did not confirm the call (${done.status}).`);
  return { hash: answer.hash, value: (done.returnValue ? scValToNative(done.returnValue) : undefined) as T };
}

/**
 * Sends a call that its contract refuses, so that the refusal is a transaction that anyone can look up. A simulation
 * stops at a refusal and cannot price the call. So the price and the approvals come from `rehearsal`: a simulation of
 * the call, or of one like it, from when it still worked. The wallet's own account pays the fee, a fraction of an XLM.
 * Gives the hash back only if the ledger shows that a contract refused with `code`.
 */
export async function refuseOnLedger(
  net: Network,
  wallet: Wallet,
  func: xdr.HostFunction,
  rehearsal: rpc.Api.SimulateTransactionSuccessResponse,
  code: number,
): Promise<string | undefined> {
  if (!wallet.signTx || func.type !== 'hostFunctionTypeInvokeContract') return undefined;
  const root = xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(func.invokeContract);
  // The very call that worked a moment ago also needs the approvals of its inner calls.
  const same = (rehearsal.result?.auth ?? []).filter(
    (a) => !signerOf(a) && a.rootInvocation.function.toXdr('base64') === root.toXdr('base64'),
  );
  const auth = same.length
    ? same
    : [
        new xdr.SorobanAuthorizationEntry({
          credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
          rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: root, subInvocations: [] }),
        }),
      ];
  const tx = new TransactionBuilder(await net.server.getAccount(wallet.address), {
    fee: String(Number(rehearsal.minResourceFee) + 100_000),
    networkPassphrase: net.passphrase,
  })
    .addOperation(Operation.invokeHostFunction({ func, auth }))
    .setSorobanData(rehearsal.transactionData.build())
    .setTimeout(PATIENCE - 10)
    .build();
  const sent = await net.server.sendTransaction(
    TransactionBuilder.fromXDR(await wallet.signTx(tx.toXDR()), net.passphrase),
  );
  if (sent.status !== 'PENDING') return undefined;
  const done = await confirmed(net.server, sent.hash);
  if (done.status !== 'FAILED') return undefined;
  return (done.diagnosticEventsXdr ?? []).some((e) => JSON.stringify(e.toJson()).includes(`"contract":${code}}`))
    ? sent.hash
    : undefined;
}
