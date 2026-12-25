import { Config, type xdr } from '@stellar/stellar-sdk';
import { SmartAccountKit, type SmartAccountConfig } from 'smart-account-kit';
import type { Wallet } from './wallet.ts';

export interface PasskeyOptions {
  rpcUrl: string;
  passphrase: string;
  account: { wasm_hash: string; webauthn_verifier: string };
  /** Address that pays for creating the account. */
  relayUrl: string;
  /** Left out in a browser. */
  webAuthn?: SmartAccountConfig['webAuthn'];
  storage?: SmartAccountConfig['storage'];
  rpId?: string;
}

/** The rule that a new account starts with: its passkey may sign any call. */
const DEFAULT_RULE = 0;

/**
 * The account wants one rule for every call that an approval covers, and an
 * approval covers nested calls too: taking an invoice also moves the advance.
 */
export function rulesFor(entry: xdr.SorobanAuthorizationEntry): number[] {
  const rules = (call: xdr.SorobanAuthorizedInvocation): number[] => [
    DEFAULT_RULE,
    ...call.subInvocations.flatMap(rules),
  ];
  return rules(entry.rootInvocation);
}

/** A smart account whose only key is a passkey. */
export class Passkeys {
  readonly #kit: SmartAccountKit;

  constructor(o: PasskeyOptions) {
    // The kit has no setting of its own for a network on this machine.
    if (/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(o.rpcUrl)) Config.setAllowHttp(true);
    this.#kit = new SmartAccountKit({
      rpcUrl: o.rpcUrl,
      networkPassphrase: o.passphrase,
      accountWasmHash: o.account.wasm_hash,
      webauthnVerifierAddress: o.account.webauthn_verifier,
      relayerUrl: o.relayUrl,
      rpName: 'PLEDGE',
      indexerUrl: false,
      horizonUrl: false,
      ...(o.webAuthn && { webAuthn: o.webAuthn }),
      ...(o.storage && { storage: o.storage }),
      ...(o.rpId && { rpId: o.rpId }),
    });
    // For each signature, and each time someone comes back, the kit asks for the ledger's number in a way that also
    // brings everything in that ledger, 700 kB to unpack. The network's health says the number alone.
    const { rpc } = this.#kit;
    rpc.getLatestLedger = async () => ({ sequence: (await rpc.getHealth()).latestLedger }) as never;
  }

  /** Creates a passkey and its account. The relay pays. */
  async create(name: string): Promise<Wallet & { hash?: string }> {
    const { contractId, submitResult } = await this.#kit.createWallet('PLEDGE', name, { autoSubmit: true });
    if (!submitResult?.success) throw new Error(submitResult?.error?.message ?? 'The account could not be created.');
    return { ...this.#wallet(contractId), hash: submitResult.hash };
  }

  /** Reopens the last session without asking, or asks for a passkey. */
  async open(prompt: boolean): Promise<Wallet | undefined> {
    const found = await this.#kit.connectWallet({ prompt });
    return found ? this.#wallet(found.contractId) : undefined;
  }

  close = () => this.#kit.disconnect();

  #wallet = (address: string): Wallet => ({
    address,
    kind: 'passkey',
    approve: (entry) => this.#kit.signAuthEntry(entry, { contextRuleIds: rulesFor(entry) }),
  });
}
