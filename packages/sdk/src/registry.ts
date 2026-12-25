import { rpc } from '@stellar/stellar-sdk';
import type { ClientOptions } from '@stellar/stellar-sdk/contract';
import { Client } from './generated/client.ts';

export type Registry = Client;
export type RegistryOptions = Pick<
  ClientOptions,
  | 'contractId'
  | 'rpcUrl'
  | 'networkPassphrase'
  | 'publicKey'
  | 'signTransaction'
  | 'signAuthEntry'
  | 'allowHttp'
  | 'server'
>;

/** The register on Stellar's test network. */
export const TESTNET = {
  contractId: 'CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  networkPassphrase: 'Test SDF Network ; September 2015',
} as const satisfies RegistryOptions;

/** Opens the registry. Without a signer, only read calls can be sent. */
export const connect = (options: RegistryOptions): Registry => new Client(options);

/** One sentence per contract error, written for the person who caused it. */
export const ERRORS = {
  1: ['AlreadyRegistered', 'This invoice is already in the register.'],
  2: ['AlreadyPledged', 'Another financier already owns this invoice.'],
  3: ['BadGovSignature', 'The government signature does not match this document.'],
  4: ['UnknownKid', 'The document was signed with a key the register does not know.'],
  5: ['KeyExpired', 'The signing key was not in use on the invoice date.'],
  6: ['InCancelWindow', 'The invoice can still be cancelled. Try again 24 hours after it was issued.'],
  7: ['AmountExceedsSigned', 'The advance is larger than the invoice itself.'],
  8: ['AdvanceExceedsQuote', 'The advance is above the share of the invoice that can be financed.'],
  9: ['LevelTooLow', 'The invoice is less verified than this financier requires.'],
  10: ['NotOwner', 'Only the invoice owner can do this.'],
  11: ['NotSeller', 'Only the seller can do this.'],
  12: ['BadChave', 'This is not a valid NF-e access key.'],
  13: ['BadCheckDigit', 'The check digit is wrong. Compare the access key with the invoice.'],
  14: ['OracleStale', 'There is no recent exchange rate. Try again in a few minutes.'],
  15: ['OracleDeviation', 'The exchange rate is moving too fast. Try again later.'],
  16: ['Disputed', 'The buyer disputes this invoice.'],
  17: ['NothingOwed', 'Nothing is owed on this invoice.'],
  18: ['SellerNotBound', 'The tax identifier on the invoice is not linked to this account.'],
  19: ['Unsupported', 'The register does not accept this currency, token or document type.'],
  20: ['NotFound', 'This invoice is not in the register.'],
  21: ['NotOffered', 'The seller has not offered the invoice on these terms.'],
  22: ['BadDocument', 'The document is damaged or incomplete.'],
  23: ['BadAmount', 'The amount must be positive and realistic.'],
  24: ['NotBuyer', 'Only the buyer named on the invoice can do this.'],
  25: ['AlreadyBound', 'This tax identifier is linked to another account.'],
  26: ['TimelockActive', 'The waiting period for this change is not over.'],
  27: ['BadConfig', 'These settings are not valid.'],
  28: ['Closed', 'This invoice is already settled or cancelled.'],
  29: ['NotDisputed', 'This invoice is not disputed.'],
  30: ['AlreadyDecided', 'A dispute about this invoice is already over.'],
  31: ['BadProof', 'The proof does not match the values shown with it.'],
  32: ['Superseded', 'This proposal ran out, or a later decision replaced it.'],
} as const satisfies { [code: number]: readonly [string, string] };

export type ErrorCode = keyof typeof ERRORS;
export type ErrorName = (typeof ERRORS)[ErrorCode][0];

export interface RegistryError {
  code: ErrorCode;
  name: ErrorName;
  message: string;
}

/** What one of the registry's error codes means. */
export function meaningOf(code: number): RegistryError | undefined {
  if (!(code in ERRORS)) return undefined;
  const [name, message] = ERRORS[code as ErrorCode];
  return { code: code as ErrorCode, name, message };
}

const codeIn = (text: string | undefined) => {
  const found = /Error\(Contract, #(\d+)\)/.exec(text ?? '')?.[1];
  return found === undefined ? undefined : Number(found);
};

/**
 * Finds the registry's error code in whatever a failed call threw. Only for calls that no other contract can
 * refuse: a token's error 10 looks the same as the registry's. Use `refusalOf` for calls that move money.
 */
export function registryError(e: unknown): RegistryError | undefined {
  const text = e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e);
  return meaningOf(codeIn(text) ?? 0);
}

/** A contract's refusal. Every contract numbers its errors itself, so the code means nothing without the contract. */
export interface Refusal {
  /** Missing when the network sent no diagnostic events. */
  contract: string | undefined;
  code: number;
}

/**
 * Reads who refused a simulated call. The error text has only the code. The diagnostic events end with the error's
 * way up through the contracts, and the first of these names the contract that raised it.
 */
export function refusalOf(sim: rpc.Api.SimulateTransactionErrorResponse): Refusal | undefined {
  const code = codeIn(sim.error);
  if (code === undefined) return undefined;
  let contract: string | undefined;
  for (const { topics, contractId } of rpc.inspectDiagnosticEvents(sim).reverse()) {
    if (topics[0] === 'error') contract = contractId ?? contract;
    else if (topics[0] !== 'log') break;
  }
  return { contract, code };
}

const TOKEN_ERRORS: { [code: number]: string } = {
  10: 'There is not enough money in this account.',
  11: 'The issuer does not let this account use the token.',
  13: 'This account cannot hold the token yet.',
};
/** What a refusal by a Stellar asset contract means. */
export const tokenMeaning = (code: number): string | undefined => TOKEN_ERRORS[code];

/** True if a financier could take the invoice now. Costs nothing: simulated. */
export async function checkFree(registry: Registry, key: Uint8Array): Promise<boolean> {
  return (await registry.is_free({ key })).result;
}

export type Network = 'testnet' | 'public';

export const explorerLink = (kind: 'tx' | 'contract' | 'account', id: string, network: Network = 'testnet') =>
  `https://stellar.expert/explorer/${network}/${kind}/${id}`;

export const rpcServer = (url: string) => new rpc.Server(url, { allowHttp: url.startsWith('http://') });
