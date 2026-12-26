// Network access shared by the deployment and evaluation scripts.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import {
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { type AssembledTransaction, basicNodeSigner } from '@stellar/stellar-sdk/contract';
import { type Registry, codeOf, connect } from '@pledge/sdk';
import { refusedCallBy } from '@pledge/wallet';
import { root } from './root.ts';

export { root };

// Node gives up on an address after 250 ms, which a busy machine exceeds.
setDefaultAutoSelectFamilyAttemptTimeout(5_000);

/** At five seconds each. */
const LEDGERS_A_DAY = 17_280;

export const read = (path: string) => readFileSync(root + path);
export const wasm = (name: string) => read(`target/wasm32v1-none/release/${name}.wasm`);
export const codeKey = (hash: Uint8Array) =>
  xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash) }));
export const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export type NetworkName = 'local' | 'testnet';
export const networks = {
  local: {
    rpcUrl: process.env.LOCAL_RPC_URL ?? 'http://localhost:8000/rpc',
    friendbot: process.env.LOCAL_FRIENDBOT_URL ?? 'http://localhost:8000/friendbot',
    passphrase: Networks.STANDALONE as string,
  },
  testnet: {
    rpcUrl: process.env.RPC_URL ?? 'https://soroban-testnet.stellar.org',
    friendbot: 'https://friendbot.stellar.org',
    passphrase: Networks.TESTNET as string,
  },
};

export function networkArg(fallback: NetworkName = 'local'): NetworkName {
  const name = process.argv[2] ?? fallback;
  if (name !== 'local' && name !== 'testnet') throw new Error(`unknown network: ${name}`);
  return name;
}

export class Net {
  readonly server: rpc.Server;
  readonly name: NetworkName;
  readonly passphrase: string;
  /** The ledger of the last transaction sent from here. */
  #last = 0;
  constructor(name: NetworkName) {
    this.name = name;
    this.passphrase = networks[name].passphrase;
    this.server = new rpc.Server(networks[name].rpcUrl, { allowHttp: name === 'local' });
  }

  async fund(key: Keypair): Promise<Keypair> {
    for (let attempt = 1; ; attempt++) {
      const r = await fetch(`${networks[this.name].friendbot}?addr=${key.publicKey()}`);
      if (r.ok) return key;
      const text = await r.text();
      if (/op_already_exists|already funded/i.test(text)) return key;
      if (attempt === 5) throw new Error(`friendbot: ${r.status} ${text.slice(0, 300)}`);
      await sleep(2000 * attempt);
    }
  }

  fundedKey = (): Promise<Keypair> => this.fund(Keypair.random());

  async #build(source: string, ops: xdr.Operation[]) {
    const tx = new TransactionBuilder(await this.server.getAccount(source), {
      fee: String(Number(BASE_FEE) * 100),
      networkPassphrase: this.passphrase,
    });
    ops.forEach((op) => tx.addOperation(op));
    return tx.setTimeout(120).build();
  }

  /** Never answers from before our own last transaction: one of the network's servers can be a ledger behind another. */
  async simulate(source: string, op: xdr.Operation) {
    for (let tries = 1; ; tries++) {
      const sim = await this.server.simulateTransaction(await this.#build(source, [op]));
      if (sim.latestLedger >= this.#last) {
        if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
        return sim;
      }
      if (tries === 20) throw new Error(`the network's server stays behind ledger ${this.#last}`);
      await sleep(1_000);
    }
  }

  async #outcome(hash: string) {
    const done = await this.server.pollTransaction(hash, { attempts: 60 });
    if (done.status !== 'NOT_FOUND') this.#last = Math.max(this.#last, done.ledger);
    return done;
  }

  /** Sends one contract call, or any number of classic operations. */
  async submit(signers: Keypair | Keypair[], ...ops: xdr.Operation[]) {
    const keys = [signers].flat();
    let tx = await this.#build(keys[0]!.publicKey(), ops);
    if (tx.operations.some((o) => o.type === 'invokeHostFunction')) tx = await this.server.prepareTransaction(tx);
    keys.forEach((k) => tx.sign(k));
    const sent = await this.server.sendTransaction(tx);
    if (sent.status !== 'PENDING') throw new Error(`rejected: ${JSON.stringify(sent.errorResult ?? sent.status)}`);
    const done = await this.#outcome(sent.hash);
    if (done.status !== 'SUCCESS') throw new Error(`${done.status}: ${sent.hash}`);
    return { ...done, hash: sent.hash };
  }

  /**
   * Submits a call that the contract will refuse, so that the refusal has a transaction hash. Its resources come from
   * `similar`, a call that does succeed. Fails unless the contract itself refused with `code`.
   */
  async submitRefused(
    signer: Keypair,
    op: xdr.Operation,
    similar: rpc.Api.SimulateTransactionSuccessResponse,
    code: number,
  ) {
    const func = op.body.type === 'invokeHostFunction' ? op.body.invokeHostFunctionOp.hostFunction : undefined;
    if (func?.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a contract call');
    const tx = await refusedCallBy(this, signer.publicKey(), func, similar);
    tx.sign(signer);
    const sent = await this.server.sendTransaction(tx);
    if (sent.status !== 'PENDING') throw new Error(`rejected: ${JSON.stringify(sent.errorResult ?? sent.status)}`);
    const done = await this.#outcome(sent.hash);
    if (done.status !== 'FAILED') throw new Error(`expected a refusal, got ${done.status}: ${sent.hash}`);
    const said = codeOf(done)?.code;
    if (said !== code) throw new Error(`refused with ${said ?? 'no code'}, not ${code}: ${sent.hash}`);
    return { hash: sent.hash };
  }

  callOp = (registry: Registry, fn: string, args: object): xdr.Operation =>
    call(registry.options.contractId, fn, ...registry.spec.funcArgsToScVals(fn, args));

  success(tx: AssembledTransaction<unknown>): rpc.Api.SimulateTransactionSuccessResponse {
    if (!tx.simulation || !rpc.Api.isSimulationSuccess(tx.simulation)) throw new Error('the call did not succeed');
    return tx.simulation;
  }

  async upload(signer: Keypair, code: Buffer): Promise<Buffer> {
    await this.submit(signer, Operation.uploadContractWasm({ wasm: code }));
    return createHash('sha256').update(code).digest();
  }

  async deploy(signer: Keypair, code: Buffer, constructorArgs: xdr.ScVal[] = []): Promise<string> {
    const wasmHash = await this.upload(signer, code);
    const done = await this.submit(
      signer,
      Operation.createCustomContract({
        address: Address.fromString(signer.publicKey()),
        wasmHash,
        constructorArgs,
      }),
    );
    return Address.fromScVal(done.returnValue!).toString();
  }

  /** Pays the rent of ledger entries for the next `days`, and first restores those whose rent ran out. */
  async rent(signer: Keypair, keys: xdr.LedgerKey[], days: number) {
    const left = await this.daysLeft(keys);
    const archived = keys.filter((_, i) => left[i] !== undefined && left[i]! < 0);
    if (archived.length > 0) {
      await this.#maintain(
        signer,
        Operation.restoreFootprint({}),
        new SorobanDataBuilder().setReadWrite(archived).build(),
      );
    }
    await this.#maintain(
      signer,
      Operation.extendFootprintTtl({ extendTo: days * LEDGERS_A_DAY }),
      new SorobanDataBuilder().setReadOnly(keys).build(),
    );
  }

  /** For how many days each entry stays live: below zero if it is archived, undefined if it does not exist. */
  async daysLeft(keys: xdr.LedgerKey[]): Promise<(number | undefined)[]> {
    const { entries, latestLedger } = await this.server.getLedgerEntries(...keys);
    const until = new Map(entries.map((e) => [e.key.toXDR('base64'), e.liveUntilLedgerSeq ?? 0]));
    return keys.map((k) => {
      const ledger = until.get(k.toXDR('base64'));
      return ledger === undefined ? undefined : (ledger - latestLedger) / LEDGERS_A_DAY;
    });
  }

  async #maintain(signer: Keypair, op: xdr.Operation, footprint: xdr.SorobanTransactionData) {
    const tx = new TransactionBuilder(await this.server.getAccount(signer.publicKey()), {
      fee: BASE_FEE,
      networkPassphrase: this.passphrase,
    })
      .addOperation(op)
      .setSorobanData(footprint)
      .setTimeout(120)
      .build();
    const prepared = await this.server.prepareTransaction(tx);
    prepared.sign(signer);
    const { hash } = await this.server.sendTransaction(prepared);
    const done = await this.#outcome(hash);
    if (done.status !== 'SUCCESS') throw new Error(`rent: ${done.status} ${hash}`);
  }

  /** The entry of a contract and the entry of the code that it runs. */
  async entriesOf(id: string): Promise<[instance: xdr.LedgerKey, code: xdr.LedgerKey]> {
    const { key, val } = await this.server.getContractData(id, xdr.ScVal.scvLedgerKeyContractInstance());
    const data = val.type === 'contractData' ? val.contractData.val : undefined;
    const exe = data?.type === 'scvContractInstance' ? data.instance.executable : undefined;
    if (exe?.type !== 'contractExecutableWasm') throw new Error(`${id} runs no code of its own`);
    return [key, codeKey(exe.wasmHash.value)];
  }

  /** Deploys the contract of a classic asset, unless someone already did. */
  async assetContract(signer: Keypair, asset: Asset): Promise<string> {
    const id = asset.contractId(this.passphrase);
    const key = new Contract(id).getFootprint();
    if ((await this.server.getLedgerEntries(key)).entries.length === 0) {
      await this.submit(signer, Operation.createStellarAssetContract({ asset }));
    }
    return id;
  }

  async balance(token: string, owner: string, reader: string): Promise<bigint> {
    const sim = await this.simulate(reader, call(token, 'balance', Address.fromString(owner).toScVal()));
    return scValToNative(sim.result!.retval);
  }

  /** A client that signs as `key`. */
  registry(contractId: string, key: Keypair): Registry {
    return connect({
      contractId,
      rpcUrl: networks[this.name].rpcUrl,
      networkPassphrase: this.passphrase,
      publicKey: key.publicKey(),
      allowHttp: this.name === 'local',
      ...basicNodeSigner(key, this.passphrase),
    });
  }

  /** The instruction limit validators enforce now, read from the ledger. */
  async instructionLimit(): Promise<number> {
    const key = xdr.LedgerKey.configSetting(
      new xdr.LedgerKeyConfigSetting({
        configSettingId: xdr.ConfigSettingId.configSettingContractComputeV0,
      }),
    );
    const { entries } = await this.server.getLedgerEntries(key);
    const entry = entries[0]?.val;
    if (entry?.type !== 'configSetting' || entry.configSetting.type !== 'configSettingContractComputeV0') {
      throw new Error('compute settings not found');
    }
    return Number(entry.configSetting.contractCompute.txMaxInstructions);
  }
}

export const call = (id: string, fn: string, ...args: xdr.ScVal[]) => new Contract(id).call(fn, ...args);

type Unwrapped<T> = T extends { unwrap(): infer U } ? U : T;

/** Signs for everyone who must approve, sends, and returns value and hash. */
export async function send<T>(
  pending: Promise<AssembledTransaction<T>>,
  passphrase?: string,
  cosigners: Keypair[] = [],
): Promise<{ value: Unwrapped<T>; hash: string; ledger: number; instructions: number; fee: number }> {
  const tx = await pending;
  if (tx.simulation && rpc.Api.isSimulationError(tx.simulation)) throw new Error(tx.simulation.error);
  const result = tx.result as { isErr?: () => boolean; unwrapErr?: () => { message: string } };
  if (result?.isErr?.()) throw new Error(result.unwrapErr!().message);
  for (const key of cosigners) {
    const { signAuthEntry } = basicNodeSigner(key, passphrase!);
    await tx.signAuthEntries({ address: key.publicKey(), signAuthEntry });
  }
  const sent = await tx.signAndSend({ force: true });
  const response = sent.getTransactionResponse;
  if (response?.status !== 'SUCCESS') throw new Error(`failed: ${sent.sendTransactionResponse?.hash}`);
  const value = sent.result as { unwrap?: () => Unwrapped<T> };
  return {
    value: typeof value?.unwrap === 'function' ? value.unwrap() : (sent.result as Unwrapped<T>),
    hash: sent.sendTransactionResponse!.hash,
    ledger: response.ledger,
    instructions:
      response.envelopeXdr.type === 'envelopeTypeTx' ? sorobanInstructions(response.envelopeXdr.v1.tx.ext) : 0,
    fee: Number(response.resultXdr.feeCharged),
  };
}

const sorobanInstructions = (ext: xdr.TransactionExt): number =>
  'sorobanData' in ext ? ext.sorobanData.resources.instructions : 0;

// The commit a result came from, and whether the working tree had changes not yet committed.
// The results of other measurements do not count: no measurement depends on them being committed.
function source() {
  try {
    const git = (...a: string[]) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim();
    return {
      commit: git('rev-parse', 'HEAD'),
      uncommitted_changes: git('status', '--porcelain', '--untracked-files=no', '--', '.', ':!eval/results') !== '',
    };
  } catch {
    return {};
  }
}

/** On a register other than the public one, a result says which, and which code that one runs. */
function elsewhere() {
  if (!process.env.PLEDGE_DEPLOYMENT) return {};
  const { registry, wasm_hash } = JSON.parse(readFileSync(process.env.PLEDGE_DEPLOYMENT, 'utf8'));
  return { registry, wasm_hash };
}

export function writeResult(name: string, data: object) {
  mkdirSync(`${root}eval/results`, { recursive: true });
  const body = { generated_at: new Date().toISOString(), ...source(), ...elsewhere(), ...data };
  writeFileSync(`${root}eval/results/${name}.json`, JSON.stringify(body, null, 2) + '\n');
  return body;
}
