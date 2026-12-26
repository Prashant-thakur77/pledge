import { Account, Address, Keypair, Networks, SorobanDataBuilder, rpc, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import {
  CallError,
  type Meanings,
  type Network,
  type Submit,
  askAgain,
  keyWallet,
  refuseOnLedger,
  rulesFor,
  send,
  signerOf,
  steady,
} from '../src/index.ts';
import { refused as says, used } from '../../sdk/test/events.ts';

const CONTRACT = 'CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ';
const [me, binder] = [Keypair.random(), Keypair.random()];
const args = new xdr.InvokeContractArgs({
  contractAddress: Address.fromString(CONTRACT).toScAddress(),
  functionName: 'bind',
  args: [],
});
const func = xdr.HostFunction.hostFunctionTypeInvokeContract(args);
const entryFor = (account: string) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(account).toScAddress(),
        nonce: 1n,
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(args),
      subInvocations: [],
    }),
  });

function network(answer: object) {
  const server = {
    getAccount: async (id: string) => new Account(id, '0'),
    getHealth: async () => ({ latestLedger: 100 }),
    simulateTransaction: async () => answer,
    getTransaction: async () => ({ status: 'SUCCESS', returnValue: xdr.ScVal.scvU32(7) }),
  } as unknown as rpc.Server;
  return { server, passphrase: Networks.TESTNET } satisfies Network;
}
const ok = (...accounts: string[]) => ({
  transactionData: new SorobanDataBuilder(),
  result: { auth: accounts.map(entryFor), retval: xdr.ScVal.scvVoid() },
});
const accepts = () => vi.fn<Submit>(async () => ({ success: true, hash: 'ab' }));

describe('send', () => {
  it('signs for the wallet and leaves other signatures open', async () => {
    const net = network(ok(me.publicKey(), binder.publicKey()));
    const submit = accepts();
    expect(await send(net, keyWallet(me, net.server, net.passphrase), func, submit)).toEqual({ hash: 'ab', value: 7 });
    const auth = submit.mock.calls[0]![0].auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64'));
    expect(auth.map(signerOf)).toEqual([me.publicKey(), binder.publicKey()]);
    const signed = auth.map(
      (a) => a.credentials.type === 'sorobanCredentialsAddress' && a.credentials.address.signature.type !== 'scvVoid',
    );
    expect(signed).toEqual([true, false]);
  });

  it('waits for a slow ledger and a silent server, until the call can no longer go through', async () => {
    vi.useFakeTimers();
    try {
      const net = network(ok(me.publicKey()));
      let asked = 0;
      const late = (after: number) => {
        net.server.getTransaction = (async () => {
          if (++asked % 7 === 0) throw new Error('HTTP 503');
          return asked > after ? { status: 'SUCCESS', returnValue: xdr.ScVal.scvU32(7) } : { status: 'NOT_FOUND' };
        }) as never;
      };
      const outcome = async () => {
        const result = send(net, keyWallet(me, net.server, net.passphrase), func, accepts()).catch(
          (e: Error) => e.message,
        );
        await vi.advanceTimersByTimeAsync(140_000);
        return result;
      };
      late(100);
      expect(await outcome()).toEqual({ hash: 'ab', value: 7 });
      asked = 0;
      late(Infinity);
      expect(await outcome()).toMatch(/has not confirmed this call yet/);
      expect(asked).toBeGreaterThan(120);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a refusal of the registry before anyone signs', async () => {
    const net = network({ error: 'HostError: Error(Contract, #2)\nmore' });
    const wallet = keyWallet(me, net.server, net.passphrase);
    const approve = vi.spyOn(wallet, 'approve');
    const submit = accepts();
    const error = await send(net, wallet, func, submit).catch((e) => e);
    expect(error).toBeInstanceOf(CallError);
    expect(error).toMatchObject({ code: 2, message: 'Another financier already owns this invoice.' });
    expect(approve).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('explains a refusal in the words of the contract that made it', async () => {
    const TOKEN = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
    const said = (contract: string, code: number) => ({
      error: `HostError: Error(Contract, #${code})`,
      events: [
        new xdr.DiagnosticEvent({
          inSuccessfulContractCall: false,
          event: new xdr.ContractEvent({
            ext: xdr.ExtensionPoint.v0(),
            type: xdr.ContractEventType.diagnostic,
            contractId: (Address.fromString(contract).toScAddress() as xdr.ScAddressContract).contractId,
            body: xdr.ContractEventBody.v0(
              new xdr.ContractEventV0({ topics: [xdr.ScVal.scvSymbol('error')], data: xdr.ScVal.scvVoid() }),
            ),
          }),
        }),
      ],
    });
    const refused = (answer: object, meanings?: Meanings) => {
      const net = network(answer);
      return send(net, keyWallet(me, net.server, net.passphrase), func, accepts(), meanings).catch((e) => e);
    };
    // Error 10 is NotOwner in the registry. From a token it says nothing about the invoice.
    expect(await refused(said(CONTRACT, 10))).toMatchObject({
      code: 10,
      message: 'Only the invoice owner can do this.',
    });
    expect(await refused(said(TOKEN, 10))).toMatchObject({
      code: undefined,
      message: 'There is not enough money in this account.',
    });
    expect(await refused(said(TOKEN, 13))).toMatchObject({
      code: undefined,
      message: 'This account cannot hold the token yet.',
    });
    // A vault passes on what the registry refused.
    const vault = { [TOKEN]: () => ({ message: 'The vault says no.' }) };
    expect(await refused(said(TOKEN, 2), vault)).toMatchObject({ message: 'The vault says no.' });
    expect(await refused(said(CONTRACT, 2), vault)).toMatchObject({
      message: 'The contract refused this call with its error 2.',
    });
  });

  it('passes on what the relay says when it refuses', async () => {
    const net = network(ok(me.publicKey()));
    const submit: Submit = async () => ({ success: false, error: 'Too many requests.' });
    await expect(send(net, keyWallet(me, net.server, net.passphrase), func, submit)).rejects.toThrow(
      'Too many requests.',
    );
  });
});

describe('a call that passed its simulation and was refused after all', () => {
  const TOKEN = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
  const taken = { code: 2, refused: true, message: 'Another financier already owns this invoice.' };
  /** Simulations answer in turn; the last one goes on. The ledger says `outcome`. */
  const run = async (
    outcome: object,
    {
      then = ok(me.publicKey()) as object,
      submit = accepts() as Submit,
      meanings,
    }: {
      then?: object;
      submit?: Submit;
      meanings?: Meanings;
    } = {},
  ) => {
    const net = network(then);
    const answers = [ok(me.publicKey())];
    net.server.simulateTransaction = (async () => answers.shift() ?? then) as never;
    net.server.getTransaction = (async () => outcome) as never;
    return send(net, keyWallet(me, net.server, net.passphrase), func, submit, meanings).then(
      () => undefined,
      (e: unknown) => e,
    );
  };
  const failed = (...diagnosticEventsXdr: xdr.DiagnosticEvent[]) => ({ status: 'FAILED', diagnosticEventsXdr });

  it('says who won the race, from the events of the ledger', async () => {
    const error = await run(failed(says(CONTRACT, 2)));
    expect(error).toBeInstanceOf(CallError);
    expect(error).toMatchObject(taken);
  });

  it('explains the refusal of another contract as a simulation does', async () => {
    expect(await run(failed(says(TOKEN, 10)))).toMatchObject({
      code: undefined,
      refused: true,
      message: 'There is not enough money in this account.',
    });
    const meanings = { [CONTRACT]: (code: number) => ({ message: `The vault says ${code}.` }) };
    expect(await run(failed(says(CONTRACT, 4)), { meanings })).toMatchObject({ message: 'The vault says 4.' });
  });

  it('asks the contract again when the server kept no events', async () => {
    const then = { error: 'HostError: Error(Contract, #2)', events: [says(CONTRACT, 2)] };
    expect(await run({ status: 'FAILED' }, { then })).toMatchObject(taken);
    // It failed on the ledger all the same, and did nothing.
    expect(await run({ status: 'FAILED' })).toMatchObject({
      code: undefined,
      refused: true,
      message: 'The network did not confirm the call (FAILED).',
    });
  });

  it('does not call an approval that was used before a refusal', async () => {
    const message = expect.stringContaining('most likely went through');
    expect(await run(failed(used(CONTRACT)))).toMatchObject({ code: undefined, refused: false, message });
    const submit: Submit = async () => ({
      success: false,
      error: 'This approval was used a moment ago, so the call most likely went through.',
      refused: true,
      earlier: true,
    });
    expect(await run({}, { submit })).toMatchObject({ code: undefined, refused: false, message });
  });

  it("puts the relay's report of a refusal in the words of the contract", async () => {
    const answer = { success: false, error: 'The contract refused this call with its error 4.', refused: true };
    const submit: Submit = async () => answer;
    const then = { error: 'HostError: Error(Contract, #4)', events: [says(CONTRACT, 4)] };
    const meanings = { [CONTRACT]: () => ({ message: 'The vault holds enough of this seller.' }) };
    expect(await run({}, { submit, then, meanings })).toMatchObject({
      refused: true,
      message: 'The vault holds enough of this seller.',
    });
    expect(await run({}, { submit })).toMatchObject({ code: undefined, refused: true, message: answer.error });
    expect(await run({}, { submit: async () => ({ ...answer, code: 2, error: taken.message }) })).toMatchObject(taken);
    // A relay that did not send the call has refused nothing.
    const busy: Submit = async () => ({ success: false, error: 'Too many requests.' });
    expect(await run({}, { submit: busy })).toMatchObject({ refused: false, message: 'Too many requests.' });
  });
});

describe('a refusal that is put on the ledger', () => {
  const other = new xdr.InvokeContractArgs({
    contractAddress: Address.fromString(CONTRACT).toScAddress(),
    functionName: 'pay',
    args: [],
  });
  const approval = (call: xdr.InvokeContractArgs, inner: xdr.InvokeContractArgs[] = []) =>
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call),
        subInvocations: inner.map(
          (c) =>
            new xdr.SorobanAuthorizedInvocation({
              function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(c),
              subInvocations: [],
            }),
        ),
      }),
    });
  const run = async (
    outcome: object,
    auth: xdr.SorobanAuthorizationEntry[] = [],
    status: string | Error = 'PENDING',
  ) => {
    const sent = vi.fn(
      async (_: {
        fee: string;
        source: string;
        operations: { auth?: xdr.SorobanAuthorizationEntry[] }[];
        signatures: unknown[];
        hash(): Uint8Array;
      }) => {
        if (status instanceof Error) throw status;
        return { status, hash: 'cd' };
      },
    );
    const server = {
      getAccount: async (id: string) => new Account(id, '7'),
      sendTransaction: sent,
      getTransaction: async () => outcome,
    } as unknown as rpc.Server;
    const rehearsal = {
      transactionData: new SorobanDataBuilder(),
      minResourceFee: '5000',
      result: { auth, retval: xdr.ScVal.scvVoid() },
    } as unknown as rpc.Api.SimulateTransactionSuccessResponse;
    const done = await refuseOnLedger(
      { server, passphrase: Networks.TESTNET },
      keyWallet(me, server, Networks.TESTNET),
      func,
      rehearsal,
      2,
    );
    return { done, tx: sent.mock.calls[0]![0] };
  };

  it('is sent and paid by the wallet itself, with the price and the approvals of the rehearsal', async () => {
    const { done, tx } = await run({ status: 'FAILED', diagnosticEventsXdr: [says(CONTRACT, 2)] }, [
      approval(args, [other]),
    ]);
    expect(done).toEqual({ hash: Buffer.from(tx.hash()).toString('hex'), refused: true });
    expect(tx).toBeInstanceOf(Object);
    expect([tx.source, tx.signatures.length]).toEqual([me.publicKey(), 1]);
    expect(Number(tx.fee)).toBeGreaterThanOrEqual(105_000);
    expect(tx.operations[0]!.auth!.map((a) => a.toXdr('base64'))).toEqual([approval(args, [other]).toXdr('base64')]);
  });

  it('approves only its own call when the rehearsal was of another one', async () => {
    const { tx } = await run({ status: 'FAILED', diagnosticEventsXdr: [says(CONTRACT, 2)] }, [approval(other)]);
    expect(tx.operations[0]!.auth!.map((a) => a.toXdr('base64'))).toEqual([approval(args).toXdr('base64')]);
  });

  it('counts only if the ledger shows this very refusal', async () => {
    const refused = async (answer: object) => (await run(answer)).done?.refused;
    expect(await refused({ status: 'FAILED', diagnosticEventsXdr: [says(CONTRACT, 12)] })).toBe(false);
    expect(await refused({ status: 'FAILED' })).toBe(false);
    expect(await refused({ status: 'SUCCESS', diagnosticEventsXdr: [says(CONTRACT, 2)] })).toBe(false);
  });

  it('says that nothing was sent only if the server turned the call away', async () => {
    const answer = { status: 'FAILED', diagnosticEventsXdr: [says(CONTRACT, 2)] };
    expect((await run(answer, [], 'ERROR')).done).toBeUndefined();
    // The server took the call, and its answer got lost.
    const { done, tx } = await run(answer, [], new Error('socket hang up'));
    expect(done).toEqual({ hash: Buffer.from(tx.hash()).toString('hex'), refused: true });
  });
});

describe('a connection that drops', () => {
  it('does not fail a question that a moment later has an answer', async () => {
    vi.useFakeTimers();
    try {
      const said = async (...answers: unknown[]) => {
        const ask = vi.fn(async () => {
          const a = answers.shift();
          if (typeof a === 'object') throw a;
          return a;
        });
        const result = askAgain(ask).catch((e: unknown) => ({ failed: e }));
        await vi.advanceTimersByTimeAsync(5_000);
        return [await result, ask.mock.calls.length];
      };
      const gone = new TypeError('fetch failed');
      expect(await said(gone, gone, 'yes')).toEqual(['yes', 3]);
      expect(await said({ status: 503 }, 'yes')).toEqual(['yes', 2]);
      expect(await said({ response: { status: 429 } }, 'yes')).toEqual(['yes', 2]);
      expect(await said(gone, gone, gone, 'too late')).toEqual([{ failed: gone }, 3]);
      // A plain no is an answer.
      expect(await said({ status: 404 }, 'yes')).toEqual([{ failed: { status: 404 } }, 1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is hidden from everything that reads the network, but nothing is sent to it twice', async () => {
    const server = steady(new rpc.Server('https://rpc.example'));
    const asked: string[] = [];
    const limits: (number | undefined)[] = [];
    const plain = new rpc.Server('https://rpc.example');
    let down = true;
    plain.httpClient.post = (async (_: string, body: { method: string }, config?: { timeout?: number }) => {
      asked.push(body.method);
      limits.push(config?.timeout);
      down = !down;
      if (!down) throw new TypeError('fetch failed');
      return { data: { result: { status: 'healthy', latestLedger: 5 } } };
    }) as never;
    const flaky = steady(plain);
    expect(server).toBeInstanceOf(rpc.Server);
    expect(await flaky.getHealth()).toMatchObject({ latestLedger: 5 });
    expect(asked).toEqual(['getHealth', 'getHealth']);
    await expect(flaky.httpClient.post('https://rpc.example', { method: 'sendTransaction' })).rejects.toThrow(
      'fetch failed',
    );
    expect(asked).toHaveLength(3);
    // A read that hangs is given up. Nobody can say that a transaction was not sent, so that one has no limit here.
    expect(limits).toEqual([20_000, 20_000, undefined]);
  });

  it('asks again when a connection drops in the middle of an answer', async () => {
    // What the library is left with then: a success without its body, or with half of one.
    const answers: unknown[] = [undefined, '{"result":{"status":"hea', { result: { latestLedger: 5 } }, undefined];
    const plain = new rpc.Server('https://rpc.example');
    plain.httpClient.post = (async () => ({ status: 200, data: answers.shift() })) as never;
    const flaky = steady(plain);
    expect(await flaky.getHealth()).toMatchObject({ latestLedger: 5 });
    await expect(flaky.httpClient.post('https://rpc.example', { method: 'sendTransaction' })).rejects.toThrow(
      'Network Error',
    );
    expect(answers).toEqual([]);
  });
});

describe('passkey approvals', () => {
  it('name one rule for each call, nested ones included', () => {
    const call = (...subInvocations: xdr.SorobanAuthorizedInvocation[]) =>
      new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(args),
        subInvocations,
      });
    const entry = (rootInvocation: xdr.SorobanAuthorizedInvocation) =>
      new xdr.SorobanAuthorizationEntry({ credentials: entryFor(me.publicKey()).credentials, rootInvocation });
    expect(rulesFor(entry(call()))).toEqual([0]);
    expect(rulesFor(entry(call(call())))).toEqual([0, 0]);
    expect(rulesFor(entry(call(call(call()), call())))).toEqual([0, 0, 0, 0]);
  });
});
