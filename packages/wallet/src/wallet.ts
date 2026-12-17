import { Account, Address, BASE_FEE, Keypair, Operation, TransactionBuilder, authorizeEntry, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';
import { type ErrorCode, registryError } from '@pledge/sdk';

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
  /** Set when the registry itself refused. */
  readonly code: ErrorCode | undefined;
  constructor(message: string, code?: ErrorCode) {
    super(message);
    this.code = code;
  }
}

/** Simulations need a source account, but not an existing one. */
const NOBODY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

/** Who must sign an entry, unless it is the transaction's own source. */
export function signerOf(entry: xdr.SorobanAuthorizationEntry): string | undefined {
  const c = entry.credentials;
  const named = c.type === 'sorobanCredentialsAddress' ? c.address
    : c.type === 'sorobanCredentialsAddressV2' ? c.addressV2
    : c.type === 'sorobanCredentialsAddressWithDelegates' ? c.addressWithDelegates.addressCredentials
    : undefined;
  return named && Address.fromScAddress(named.address).toString();
}

export const keyWallet = (key: Keypair, server: rpc.Server, passphrase: string): Wallet => ({
  address: key.publicKey(),
  kind: 'test',
  approve: async (entry) => authorizeEntry(entry, key, (await server.getLatestLedger()).sequence + 120, passphrase),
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
  xdr.HostFunction.hostFunctionTypeInvokeContract(new xdr.InvokeContractArgs({
    contractAddress: Address.fromString(contract).toScAddress(), functionName: fn, args,
  }));

/** Turns a simulation error into a sentence, and a code when it knows one. The registry's by default. */
export type Explainer = (error: string) => { message: string; code?: number } | undefined;

export async function simulate(net: Network, func: xdr.HostFunction, known: Explainer = registryError) {
  const tx = new TransactionBuilder(new Account(NOBODY, '0'), { fee: BASE_FEE, networkPassphrase: net.passphrase })
    .addOperation(Operation.invokeHostFunction({ func, auth: [] }))
    .setTimeout(60)
    .build();
  const sim = await net.server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    const why = known(sim.error);
    throw new CallError(why?.message ?? explain(sim.error), why?.code as ErrorCode | undefined);
  }
  return sim;
}

function explain(error: string): string {
  if (/Error\(Contract, #1[03]\)/.test(error) && /balance|trustline/i.test(error)) {
    return /trustline/i.test(error) ? 'This account cannot hold the token yet.' : 'There is not enough money in this account.';
  }
  if (/Error\(Auth,/.test(error)) return 'The account did not approve this call.';
  return error.split('\n')[0]!.slice(0, 200);
}

export interface Sent<T> {
  hash: string;
  value: T;
}

/** Posts a prepared call to an address that pays for it. */
export type Submit = (body: { func: string; auth: string[] }) => Promise<{ success: boolean; hash?: string; error?: string; code?: number }>;

export const postTo = (url: string, extra: object = {}): Submit => async (body) => {
  const response = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, ...extra }),
  });
  return (await response.json()) as Awaited<ReturnType<Submit>>;
};

/**
 * Simulates a call, lets `wallet` approve its part, has `submit` pay for it and
 * waits until the ledger has it. A refused call throws before anyone signs.
 */
export async function send<T>(net: Network, wallet: Wallet, func: xdr.HostFunction, submit: Submit, known?: Explainer): Promise<Sent<T>> {
  const sim = await simulate(net, func, known);
  const auth = await Promise.all((sim.result?.auth ?? []).map((entry) =>
    (signerOf(entry) === wallet.address ? wallet.approve(entry) : entry)));
  const answer = await submit({ func: func.toXdr('base64'), auth: auth.map((a) => a.toXdr('base64')) });
  if (!answer.success || !answer.hash) {
    throw new CallError(answer.error ?? 'The call was not accepted.', answer.code as ErrorCode | undefined);
  }
  const done = await net.server.pollTransaction(answer.hash, { attempts: 40 });
  if (done.status !== 'SUCCESS') throw new CallError(`The network did not confirm the call (${done.status}).`);
  return { hash: answer.hash, value: (done.returnValue ? scValToNative(done.returnValue) : undefined) as T };
}
