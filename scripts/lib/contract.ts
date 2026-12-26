// Calls to contracts that have no client of their own: values for them, what they answer, and what they cost.
import { Address, type Keypair, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { codeIn } from '@pledge/sdk';
import { type Net, call } from './net.ts';

export const address = (a: string) => Address.fromString(a).toScVal();
export const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' });
export const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(Buffer.from(b));

export interface Cost {
  instructions: number;
  fee_xlm: number;
  tx: string;
}

export async function callsOn(net: Net) {
  /** Simulations need an account that exists on this network. */
  const reader = (await net.fundedKey()).publicKey();
  const costs: Record<string, Cost> = {};

  /** Sends a contract call, records its cost under `name`, and returns its value. */
  const run = async (name: string, signer: Keypair, op: xdr.Operation) => {
    const done = await net.submit(signer, op);
    const env = done.envelopeXdr;
    const ext = env.type === 'envelopeTypeTx' ? env.v1.tx.ext : undefined;
    costs[name] = {
      instructions: ext && 'sorobanData' in ext ? ext.sorobanData.resources.instructions : 0,
      fee_xlm: Number(done.resultXdr.feeCharged) / 1e7,
      tx: done.hash,
    };
    return { value: done.returnValue ? scValToNative(done.returnValue) : undefined, hash: done.hash };
  };
  const view = async (id: string, fn: string, ...args: xdr.ScVal[]) =>
    scValToNative((await net.simulate(reader, call(id, fn, ...args))).result!.retval);

  /** What the contract would say to a call: yes, or its own error. Anything else is no answer, and is thrown. */
  const answer = async (signer: Keypair, op: xdr.Operation): Promise<'accepted' | number> => {
    try {
      await net.simulate(signer.publicKey(), op);
      return 'accepted';
    } catch (e) {
      const code = codeIn((e as Error).message);
      if (code === undefined) throw e;
      return code;
    }
  };
  /** Fails unless the contract would refuse a call with its own error `code`. */
  const refusedWith = async (signer: Keypair, op: xdr.Operation, code: number) => {
    const said = await answer(signer, op);
    if (said !== code) throw new Error(`expected contract error ${code}, got ${said}`);
    return code;
  };

  /** Calls that pay a new contract's first rent cost far more than the rest. Says which ones did in this run. */
  const rentNote = (): string => {
    const all = Object.entries(costs);
    const range = (list: typeof all) => {
      const fees = list.map(([, c]) => c.fee_xlm);
      const f = (x: number) => String(Number(x.toPrecision(2)));
      return `${f(Math.min(...fees))} to ${f(Math.max(...fees))} XLM`;
    };
    const rent = all.filter(([, c]) => c.fee_xlm >= 1);
    const rest = all.filter(([, c]) => c.fee_xlm < 1);
    if (!rent.length)
      return `The contracts already existed, so no call paid a new contract's first rent. The calls charged ${range(rest)}.`;
    const names = rent
      .map(([n]) => n)
      .join(', ')
      .replace(/, ([^,]*)$/, ' and $1');
    return `The first call that touches a new contract pays its first rent, which is why ${names} charged ${range(rent)}. The other calls charged ${range(rest)}.`;
  };

  return { reader, costs, run, view, answer, refusedWith, rentNote };
}

const asText = (value: unknown) =>
  JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? String(v) : v instanceof Uint8Array ? [...v] : v));

/** Does something that must change nothing, and tells whether what `look` sees is still the same. */
export async function unchangedBy<T>(look: () => Promise<unknown>, act: () => Promise<T>) {
  const before = asText(await look());
  const done = await act();
  return { done, unchanged: asText(await look()) === before };
}
