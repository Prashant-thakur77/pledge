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

/** True if a financier could take the invoice now. Costs nothing: simulated. */
export async function checkFree(registry: Registry, key: Uint8Array): Promise<boolean> {
  return (await registry.is_free({ key })).result;
}

export type Network = 'testnet' | 'public';

export const explorerLink = (kind: 'tx' | 'contract' | 'account', id: string, network: Network = 'testnet') =>
  `https://stellar.expert/explorer/${network}/${kind}/${id}`;

export const rpcServer = (url: string) => new rpc.Server(url, { allowHttp: url.startsWith('http://') });
