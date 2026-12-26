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
import {
  NOBODY,
  type Refusal,
  codeOf,
  hostCall,
  meaningOf,
  refusalOf,
  signerOf,
  toHex,
  tokenMeaning,
  usedBefore,
} from '@pledge/sdk';

export { hostCall, signerOf };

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
  /** True if a contract or the ledger said no, so that the call did nothing. A service or a network that did not answer has refused nothing. */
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

/** How long a read may take before it counts as lost, in milliseconds. */
const READ_LIMIT = 20_000;

/** Makes a server's reads survive a connection that drops or hangs. A transaction is sent to it once: a lost answer does not say whether it went through. */
export function steady(server: rpc.Server): rpc.Server {
  const http = server.httpClient;
  const ask = http.post.bind(http);
  /** A connection that drops in the middle of an answer leaves a success without its body, on which the library stumbles. */
  const post = (async (url, data, config) => {
    const answer = await ask(url, data, config);
    if (typeof answer.data !== 'object' || answer.data === null) throw new Error('Network Error: half an answer came');
    return answer;
  }) as typeof http.post;
  http.post = ((url: string, data?: { method?: string }, config?: object) =>
    data?.method === 'sendTransaction'
      ? post(url, data, config)
      : askAgain(() => post(url, data, { timeout: READ_LIMIT, ...config }))) as typeof http.post;
  return server;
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
    throw refusal ? refusedCall(func, refusal, meanings) : new CallError(explain(sim.error), undefined, true);
  }
  return sim;
}

/** A contract's refusal in words. */
function refusedCall(func: xdr.HostFunction, { contract, code }: Refusal, meanings?: Meanings): CallError {
  const called =
    func.type === 'hostFunctionTypeInvokeContract'
      ? Address.fromScAddress(func.invokeContract.contractAddress).toString()
      : '';
  const by = contract ?? called;
  const why = (meanings ?? { [called]: meaningOf })[by]?.(code);
  if (why) return new CallError(why.message, why.code, true);
  return new CallError(
    (by !== called && tokenMeaning(code)) || `The contract refused this call with its error ${code}.`,
    undefined,
    true,
  );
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
export type Submit = (body: { func: string; auth: string[] }) => Promise<{
  success: boolean;
  hash?: string;
  error?: string;
  /** The registry's error. */
  code?: number;
  /** The network said no, so sending the same call again is no use. */
  refused?: boolean;
  /** It said no because these approvals were used before, so the call went through in another transaction. */
  earlier?: boolean;
  /** Nothing was sent, so the call will not go through later either. */
  unsent?: boolean;
}>;

/** The service turned the request away: it could not read it, does not pay for it, or got too many. */
const TURNED_AWAY = [400, 403, 429];

export const postTo =
  (url: string, extra: object = {}, ask: typeof fetch = fetch): Submit =>
  async (body) => {
    const response = await ask(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...body, ...extra }),
      // Longer than the service waits for its relays. After this the answer is lost, and the call may still go through.
      signal: AbortSignal.timeout(180_000),
    });
    const answer = (await response.json()) as Awaited<ReturnType<Submit>>;
    return TURNED_AWAY.includes(response.status) ? { ...answer, unsent: true } : answer;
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

/** Who refuses a call that had passed its simulation. As a rule somebody else was faster, and the contract says so now. */
const refusedNow = (net: Network, func: xdr.HostFunction, meanings?: Meanings): Promise<CallError | undefined> =>
  simulate(net, func, meanings).then(
    () => undefined,
    (e: unknown) => (e instanceof CallError ? e : undefined),
  );

/** Why a call failed on the ledger. The ledger's own events say it, but not every server keeps them. */
async function whyFailed(
  net: Network,
  func: xdr.HostFunction,
  done: rpc.Api.GetTransactionResponse,
  meanings?: Meanings,
): Promise<CallError> {
  if (usedBefore(done))
    return new CallError('This approval was used a moment ago, so the call most likely went through.');
  const refusal = codeOf(done);
  if (refusal) return refusedCall(func, refusal, meanings);
  return (
    (await refusedNow(net, func, meanings)) ??
    new CallError(`The network did not confirm the call (${done.status}).`, undefined, true)
  );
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
    const refused = answer.code !== undefined || (answer.refused === true && !answer.earlier);
    // The relay knows the registry's errors only. The caller may know those of the contract that refused.
    const why = refused && answer.code === undefined ? await refusedNow(net, func, meanings) : undefined;
    throw why ?? new CallError(answer.error ?? 'The call was not accepted.', answer.code, refused);
  }
  const done = await confirmed(net.server, answer.hash);
  if (done.status !== 'SUCCESS') throw await whyFailed(net, func, done, meanings);
  return { hash: answer.hash, value: (done.returnValue ? scValToNative(done.returnValue) : undefined) as T };
}

/**
 * A transaction with a call that its contract refuses, for `source` to sign and pay. A simulation stops at a refusal
 * and cannot price the call. So the price and the approvals come from `rehearsal`: a simulation of the call, or of one
 * like it, from when it still worked.
 */
export async function refusedCallBy(
  net: Network,
  source: string,
  func: Extract<xdr.HostFunction, { type: 'hostFunctionTypeInvokeContract' }>,
  rehearsal: rpc.Api.SimulateTransactionSuccessResponse,
) {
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
  return new TransactionBuilder(await net.server.getAccount(source), {
    fee: String(Number(rehearsal.minResourceFee) + 100_000),
    networkPassphrase: net.passphrase,
  })
    .addOperation(Operation.invokeHostFunction({ func, auth }))
    .setSorobanData(rehearsal.transactionData.build())
    .setTimeout(PATIENCE - 10)
    .build();
}

/**
 * Sends a call that its contract refuses, so that the refusal is a transaction that anyone can look up. The wallet's own
 * account pays the fee, a fraction of an XLM. `refused` is true only if the ledger shows that a contract refused with
 * `code`. Gives nothing back if the call was never sent.
 */
export async function refuseOnLedger(
  net: Network,
  wallet: Wallet,
  func: xdr.HostFunction,
  rehearsal: rpc.Api.SimulateTransactionSuccessResponse,
  code: number,
): Promise<{ hash: string; refused: boolean } | undefined> {
  if (!wallet.signTx || func.type !== 'hostFunctionTypeInvokeContract') return undefined;
  const tx = await refusedCallBy(net, wallet.address, func, rehearsal);
  const signed = TransactionBuilder.fromXDR(await wallet.signTx(tx.toXDR()), net.passphrase);
  // A server that took the call may still fail to say so. Then the ledger is asked.
  const sent = await net.server.sendTransaction(signed).catch(() => undefined);
  if (sent && sent.status !== 'PENDING') return undefined;
  const hash = toHex(signed.hash());
  const done = await confirmed(net.server, hash).catch(() => undefined);
  return { hash, refused: done?.status === 'FAILED' && codeOf(done)?.code === code };
}
