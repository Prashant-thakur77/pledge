import { Address, xdr } from '@stellar/stellar-sdk';

/** An approval of `func` in the name of `who`. The relay looks at the name; the network checks the signature. */
export const signedBy = (who: string, func: xdr.HostFunction) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(who).toScAddress(),
        nonce: 1n,
        signatureExpirationLedger: 1,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        (func as unknown as { invokeContract: xdr.InvokeContractArgs }).invokeContract,
      ),
      subInvocations: [],
    }),
  });
