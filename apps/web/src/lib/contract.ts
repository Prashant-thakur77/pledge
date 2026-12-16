import { scValToNative, type xdr } from '@stellar/stellar-sdk';

export { registryError, utf8, type Ask, type Derived, type InvoiceRecord, type Receipt } from '@pledge/sdk';

/** Reads a contract value. Numbers stay exact as bigint. */
export const native = <T>(v: xdr.ScVal): T => scValToNative(v) as T;
