import {
  Account,
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  xdr,
} from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { Chain, address, i128, invoke } from '../src/chain.ts';
import { keyOf } from '../src/key.ts';

const PASSPHRASE = 'Test SDF Network ; September 2015';
const TOKEN = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';

describe('the keys the service signs with', () => {
  const theirs = Keypair.random();
  const ours = keyOf(theirs.secret());

  it('stand for the same account and make the same signatures as the library', () => {
    expect(ours.publicKey()).toBe(theirs.publicKey());
    for (const text of ['', 'a', 'x'.repeat(500)]) {
      const data = Buffer.from(text);
      expect(Buffer.from(ours.sign(data))).toEqual(Buffer.from(theirs.sign(data)));
      expect(theirs.verify(data, ours.sign(data))).toBe(true);
    }
  });

  it('refuse a secret that is not one', () => {
    expect(() => keyOf(theirs.publicKey())).toThrow();
    expect(() => keyOf('')).toThrow();
  });

  it('sign a whole transaction', () => {
    const tx = (key: Keypair) => {
      const built = new TransactionBuilder(new Account(theirs.publicKey(), '1'), {
        fee: BASE_FEE,
        networkPassphrase: PASSPHRASE,
        timebounds: { minTime: 0, maxTime: 0 },
      })
        .addOperation(Operation.bumpSequence({ bumpTo: '5' }))
        .build();
      built.sign(key);
      return built.toXdr();
    };
    expect(tx(ours)).toBe(tx(theirs));
  });

  it('approve a contract call exactly as the library does', async () => {
    const call = invoke(TOKEN, 'transfer', address(theirs.publicKey()), address(TOKEN), i128(5n));
    if (call.type !== 'hostFunctionTypeInvokeContract') throw new Error('not a call');
    const entry = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: Address.fromString(theirs.publicKey()).toScAddress(),
          nonce: 5n,
          signatureExpirationLedger: 0,
          signature: xdr.ScVal.scvVoid(),
        }),
      ),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call.invokeContract),
        subInvocations: [],
      }),
    });
    const chain = new Chain('http://localhost:1', PASSPHRASE);
    chain.server.getHealth = async () => ({ latestLedger: 1000 }) as never;
    chain.server.getLatestLedger = async () => {
      throw new Error('this answer holds a whole ledger, 700 kB');
    };
    const expected = await authorizeEntry(entry, theirs, 1120, PASSPHRASE);
    expect((await chain.sign(entry, ours)).toXdr('base64')).toBe(expected.toXdr('base64'));
  });
});
