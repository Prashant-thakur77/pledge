import { Address, xdr } from '@stellar/stellar-sdk';

/** Simulations need a source account, but not an existing one. */
export const NOBODY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

export const hostCall = (contract: string, fn: string, args: xdr.ScVal[]): xdr.HostFunction =>
  xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(contract).toScAddress(),
      functionName: fn,
      args,
    }),
  );

/** Who must sign an entry, unless it is the transaction's own source. */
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
