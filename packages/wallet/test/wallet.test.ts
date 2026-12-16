import { Account, Address, Keypair, Networks, SorobanDataBuilder, rpc, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import { CallError, type Network, type Submit, keyWallet, rulesFor, send, signerOf } from '../src/index.ts';

const CONTRACT = 'CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ';
const [me, binder] = [Keypair.random(), Keypair.random()];
const args = new xdr.InvokeContractArgs({
  contractAddress: Address.fromString(CONTRACT).toScAddress(), functionName: 'bind', args: [],
});
const func = xdr.HostFunction.hostFunctionTypeInvokeContract(args);
const entryFor = (account: string) => new xdr.SorobanAuthorizationEntry({
  credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
    address: Address.fromString(account).toScAddress(), nonce: 1n, signatureExpirationLedger: 0, signature: xdr.ScVal.scvVoid(),
  })),
  rootInvocation: new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(args), subInvocations: [],
  }),
});

function network(answer: object) {
  const server = {
    getAccount: async (id: string) => new Account(id, '0'),
    getLatestLedger: async () => ({ sequence: 100 }),
    simulateTransaction: async () => answer,
    pollTransaction: async () => ({ status: 'SUCCESS', returnValue: xdr.ScVal.scvU32(7) }),
  } as unknown as rpc.Server;
  return { server, passphrase: Networks.TESTNET } satisfies Network;
}
const ok = (...accounts: string[]) => ({
  transactionData: new SorobanDataBuilder(), result: { auth: accounts.map(entryFor), retval: xdr.ScVal.scvVoid() },
});
const accepts = () => vi.fn<Submit>(async () => ({ success: true, hash: 'ab' }));

describe('send', () => {
  it('signs for the wallet and leaves other signatures open', async () => {
    const net = network(ok(me.publicKey(), binder.publicKey()));
    const submit = accepts();
    expect(await send(net, keyWallet(me, net.server, net.passphrase), func, submit)).toEqual({ hash: 'ab', value: 7 });
    const auth = submit.mock.calls[0]![0].auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64'));
    expect(auth.map(signerOf)).toEqual([me.publicKey(), binder.publicKey()]);
    const signed = auth.map((a) => a.credentials.type === 'sorobanCredentialsAddress' && a.credentials.address.signature.type !== 'scvVoid');
    expect(signed).toEqual([true, false]);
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

  it('passes on what the relay says when it refuses', async () => {
    const net = network(ok(me.publicKey()));
    const submit: Submit = async () => ({ success: false, error: 'Too many requests.' });
    await expect(send(net, keyWallet(me, net.server, net.passphrase), func, submit)).rejects.toThrow('Too many requests.');
  });
});

describe('passkey approvals', () => {
  it('name one rule for each call, nested ones included', () => {
    const call = (...subInvocations: xdr.SorobanAuthorizedInvocation[]) => new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(args), subInvocations,
    });
    const entry = (rootInvocation: xdr.SorobanAuthorizedInvocation) =>
      new xdr.SorobanAuthorizationEntry({ credentials: entryFor(me.publicKey()).credentials, rootInvocation });
    expect(rulesFor(entry(call()))).toEqual([0]);
    expect(rulesFor(entry(call(call())))).toEqual([0, 0]);
    expect(rulesFor(entry(call(call(call()), call())))).toEqual([0, 0, 0, 0]);
  });
});
