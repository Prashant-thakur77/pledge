import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  Address, BASE_FEE, Contract, Keypair, Networks, Operation, TransactionBuilder, rpc, xdr,
} from '@stellar/stellar-sdk';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export const read = (path: string) => readFileSync(root + path);

export type NetworkName = 'local' | 'testnet';
export const networks = {
  local: {
    rpcUrl: 'http://localhost:8000/rpc',
    friendbot: 'http://localhost:8000/friendbot',
    passphrase: Networks.STANDALONE,
  },
  testnet: {
    rpcUrl: 'https://soroban-testnet.stellar.org',
    friendbot: 'https://friendbot.stellar.org',
    passphrase: Networks.TESTNET,
  },
} as const;

export class Net {
  readonly server: rpc.Server;
  readonly name: NetworkName;
  constructor(name: NetworkName) {
    this.name = name;
    this.server = new rpc.Server(networks[name].rpcUrl, { allowHttp: name === 'local' });
  }

  async fundedKey(): Promise<Keypair> {
    const key = Keypair.random();
    const r = await fetch(`${networks[this.name].friendbot}?addr=${key.publicKey()}`);
    if (!r.ok) throw new Error(`friendbot: ${r.status} ${await r.text()}`);
    return key;
  }

  async #build(source: string, op: xdr.Operation) {
    return new TransactionBuilder(await this.server.getAccount(source), {
      fee: BASE_FEE, networkPassphrase: networks[this.name].passphrase,
    }).addOperation(op).setTimeout(60).build();
  }

  async simulate(source: string, op: xdr.Operation) {
    const sim = await this.server.simulateTransaction(await this.#build(source, op));
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    return sim;
  }

  async submit(signer: Keypair, op: xdr.Operation) {
    const tx = await this.server.prepareTransaction(await this.#build(signer.publicKey(), op));
    tx.sign(signer);
    const sent = await this.server.sendTransaction(tx);
    if (sent.status !== 'PENDING') throw new Error(`send: ${JSON.stringify(sent)}`);
    const done = await this.server.pollTransaction(sent.hash, { attempts: 40 });
    if (done.status !== 'SUCCESS') throw new Error(`${done.status} ${sent.hash}`);
    return { ...done, hash: sent.hash };
  }

  async deploy(signer: Keypair, wasm: Buffer): Promise<string> {
    await this.submit(signer, Operation.uploadContractWasm({ wasm }));
    const done = await this.submit(signer, Operation.createCustomContract({
      address: Address.fromString(signer.publicKey()),
      wasmHash: createHash('sha256').update(wasm).digest(),
    }));
    return Address.fromScVal(done.returnValue!).toString();
  }

  /** The instruction limit validators enforce now, read from the ledger. */
  async instructionLimit(): Promise<number> {
    const key = xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({
      configSettingId: xdr.ConfigSettingId.configSettingContractComputeV0,
    }));
    const { entries } = await this.server.getLedgerEntries(key);
    const entry = entries[0]?.val;
    if (entry?.type !== 'configSetting' || entry.configSetting.type !== 'configSettingContractComputeV0') {
      throw new Error('compute settings not found');
    }
    return Number(entry.configSetting.contractCompute.txMaxInstructions);
  }
}

export const call = (id: string, fn: string, ...args: xdr.ScVal[]) =>
  new Contract(id).call(fn, ...args);

export function writeResult(name: string, data: object) {
  mkdirSync(root + 'eval/results', { recursive: true });
  const body = { generated_at: new Date().toISOString(), ...data };
  writeFileSync(`${root}eval/results/${name}.json`, JSON.stringify(body, null, 2) + '\n');
  console.log(JSON.stringify(body, null, 2));
}
