import {
  Account,
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { type ErrorCode, ERRORS, meaningOf, refusalOf, toHex } from '@pledge/sdk';

/** Simulations need a source account, but not an existing one. */
const NOBODY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

export interface Submission {
  func: xdr.HostFunction;
  auth: xdr.SorobanAuthorizationEntry[];
}

/** An `invokeContract` function in readable form. */
export interface Call {
  contract: string;
  fn: string;
  args: xdr.ScVal[];
}

export function readCall(func: xdr.HostFunction): Call | undefined {
  if (func.type !== 'hostFunctionTypeInvokeContract') return undefined;
  const { contractAddress, functionName, args } = func.invokeContract;
  return { contract: Address.fromScAddress(contractAddress).toString(), fn: String(functionName), args: [...args] };
}

export const invoke = (contract: string, fn: string, ...args: xdr.ScVal[]): xdr.HostFunction =>
  xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(contract).toScAddress(),
      functionName: fn,
      args,
    }),
  );

export const address = (a: string) => Address.fromString(a).toScVal();
export const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });

/** The account an authorization entry speaks for. */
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

/** The network did not answer. That is not a no, so nothing may report it as one. */
export class NoAnswer extends Error {
  override name = 'NoAnswer';
}

export class Chain {
  readonly server: rpc.Server;
  readonly passphrase: string;

  constructor(url: string, passphrase: string) {
    this.server = new rpc.Server(url, { allowHttp: url.startsWith('http://') });
    this.passphrase = passphrase;
  }

  build(source: Account, { func, auth }: Submission) {
    return new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: this.passphrase })
      .addOperation(Operation.invokeHostFunction({ func, auth }))
      .setTimeout(120)
      .build();
  }

  simulate = (func: xdr.HostFunction, auth: xdr.SorobanAuthorizationEntry[] = []) =>
    this.server.simulateTransaction(this.build(new Account(NOBODY, '0'), { func, auth })).catch((e: Error) => {
      throw new NoAnswer(`the network did not answer: ${e.message}`);
    });

  read = async <T>(func: xdr.HostFunction) => (await this.readAt<T>(func)).value;

  /** An answer from the contract, with the ledger it was true in. */
  async readAt<T>(func: xdr.HostFunction): Promise<{ value: T; ledger: number }> {
    const sim = await this.simulate(func);
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    return { value: scValToNative(sim.result!.retval), ledger: sim.latestLedger };
  }

  /** The registry error that a call on the registry runs into, if any. A token's refusal is not one. */
  async refusal(func: xdr.HostFunction): Promise<ErrorCode | undefined> {
    const sim = await this.simulate(func);
    const refusal = rpc.Api.isSimulationError(sim) ? refusalOf(sim) : undefined;
    const registry = readCall(func)?.contract;
    return refusal && (refusal.contract ?? registry) === registry ? meaningOf(refusal.code)?.code : undefined;
  }

  /** Valid for about ten minutes. */
  async sign(entry: xdr.SorobanAuthorizationEntry, key: Keypair) {
    // `getLatestLedger` answers with everything in the ledger, 700 kB to unpack for one number.
    const { latestLedger } = await this.server.getHealth();
    // Given only a key, the library checks its own signature again, in JavaScript. The network checks it anyway.
    return authorizeEntry(
      entry,
      async (_, payload) => ({
        signatureScVal: xdr.ScVal.scvVec([
          nativeToScVal(
            { public_key: key.rawPublicKey(), signature: key.sign(payload) },
            { type: { public_key: ['symbol', null], signature: ['symbol', null] } },
          ),
        ]),
      }),
      latestLedger + 120,
      this.passphrase,
    );
  }

  /** Prepares a call that only `key` has to approve. */
  async signed(func: xdr.HostFunction, key: Keypair): Promise<Submission> {
    const sim = await this.simulate(func);
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    const auth = await Promise.all((sim.result?.auth ?? []).map((entry) => this.sign(entry, key)));
    return { func, auth };
  }
}

/** The invoice a registry call is about, when its arguments say so. */
export function invoiceOf({ args }: Call): string | null {
  for (const arg of args) {
    if (arg.type === 'scvBytes' && arg.bytes.value.length === 32) return toHex(arg.bytes.value);
  }
  return null;
}

export const describeError = (code: ErrorCode) => ({ code, name: ERRORS[code][0], message: ERRORS[code][1] });

const codes = new Map<string, string | null>();
/** The hash of the code a contract runs, as hex, or null if it runs none or does not exist. Kept once known. Throws when the network does not say. */
export async function codeOf(chain: Pick<Chain, 'server'>, contract: string): Promise<string | null> {
  if (codes.has(contract)) return codes.get(contract)!;
  const entry = await chain.server
    .getContractData(contract, xdr.ScVal.scvLedgerKeyContractInstance(), rpc.Durability.Persistent)
    .catch((e: { code?: number }) => {
      if (e.code === 404) return undefined;
      throw new NoAnswer(e instanceof Error ? e.message : String(e));
    });
  const data = entry?.val.type === 'contractData' ? entry.val.contractData.val : undefined;
  const exe = data?.type === 'scvContractInstance' ? data.instance.executable : undefined;
  const code = exe?.type === 'contractExecutableWasm' ? toHex(exe.wasmHash.value) : null;
  if (entry) codes.set(contract, code);
  return code;
}
