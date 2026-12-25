// Diagnostic events as the network gives them, for tests of calls that failed on the ledger.
import { StrKey, xdr } from '@stellar/stellar-sdk';

/** An event of `contract`, or one that the ledger itself adds. */
export const event = (contract: string | null, topics: xdr.ScVal[]) =>
  new xdr.DiagnosticEvent({
    inSuccessfulContractCall: false,
    event: new xdr.ContractEvent({
      ext: xdr.ExtensionPoint.v0(),
      type: xdr.ContractEventType.diagnostic,
      contractId: contract === null ? null : new xdr.ContractId(StrKey.decodeContract(contract)),
      body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data: xdr.ScVal.scvVoid() })),
    }),
  });
export const symbol = (name: string) => xdr.ScVal.scvSymbol(name);
/** A contract's refusal. */
export const refused = (contract: string | null, code: number) =>
  event(contract, [symbol('error'), xdr.ScVal.scvError(xdr.ScError.sceContract(code))]);
/** The network's refusal of an approval. */
export const auth = (contract: string, code: xdr.ScErrorCode) =>
  event(contract, [symbol('error'), xdr.ScVal.scvError(xdr.ScError.sceAuth(code))]);
/** The network's answer when an approval was used before. */
export const used = (contract: string) => auth(contract, xdr.ScErrorCode.scecExistingValue);
