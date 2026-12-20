// Pays network fees for people who have no XLM. The relay can choose what it
// pays for, but not what a user signs: every call carries the user's own
// authorization, which the relay cannot change.
import { Keypair, xdr } from '@stellar/stellar-sdk';
import { registryError, toHex } from '@pledge/sdk';
import { type Chain, type Submission, readCall, signerOf } from './chain.ts';

export type RelayResult = { success: true; hash: string; status: string } | { success: false; error: string; code?: number };
export type Relay = (call: Submission) => Promise<RelayResult>;

export interface RelayPolicy {
  registry: string;
  tokens: string[];
  /** Other contracts that build on the registry, with the calls paid for on each. */
  contracts?: Record<string, readonly string[]>;
  /** Code that a sponsored account may run, as hex SHA-256. */
  accountWasm?: string;
}

const REGISTRY_CALLS = new Set([
  'register', 'ack', 'bind', 'ask', 'pledge', 'pay', 'transfer_pledge', 'release', 'cancel', 'dispute', 'bump',
]);
/** Calls on the vault and the notes factory. */
export const VAULT_CALLS = ['deposit', 'redeem', 'finance', 'settle'] as const;
export const NOTES_CALLS = ['issue'] as const;
/** Calls on the cover pool. The passport's `observe` is not paid for: it needs no signature, so anyone could repeat it
 * at the relay's cost, and the service already makes these calls itself. */
export const COVER_CALLS = ['buy', 'claim', 'end', 'deposit', 'redeem'] as const;
/** Calls on a note, which the factory deploys for each invoice, so only its code identifies it. */
export const NOTE_CALLS = new Set(['transfer', 'redeem']);

/** Says why the relay will not pay for a call, or nothing if it will. */
export function refusedBy(policy: RelayPolicy, { func, auth }: Submission): string | undefined {
  if (auth.length > 4) return 'Too many signatures.';
  // Source credentials would act as the relay's own account.
  if (auth.some((a) => signerOf(a) === undefined)) return 'Every signature must name its account.';
  if (func.type === 'hostFunctionTypeCreateContractV2') {
    const code = func.createContractV2.executable;
    const allowed = code.type === 'contractExecutableWasm'
      && toHex(code.wasmHash.value) === policy.accountWasm;
    return allowed ? undefined : 'Only passkey accounts can be created here.';
  }
  const call = readCall(func);
  if (!call) return 'This service only pays for contract calls.';
  if (call.contract === policy.registry && REGISTRY_CALLS.has(call.fn)) return undefined;
  if (policy.tokens.includes(call.contract) && call.fn === 'transfer') return undefined;
  if (policy.contracts?.[call.contract]?.includes(call.fn)) return undefined;
  return 'This service only pays for calls to the registry, its tokens, the vault, the notes and the cover pool.';
}

export function parseSubmission(body: unknown): Submission {
  const { func, auth } = (body ?? {}) as { func?: unknown; auth?: unknown };
  if (typeof func !== 'string' || !Array.isArray(auth) || !auth.every((a) => typeof a === 'string')) {
    throw new TypeError('expected { func, auth }');
  }
  return {
    func: xdr.HostFunction.fromXdr(func, 'base64'),
    auth: auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64')),
  };
}

/** Sends through a hosted relayer, which owns the fee-paying accounts. */
export function channelsRelay(url: string, apiKey: string): Relay {
  return async ({ func, auth }) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ params: { func: func.toXdr('base64'), auth: auth.map((a) => a.toXdr('base64')) } }),
      signal: AbortSignal.timeout(90_000),
    });
    const answer = (await response.json().catch(() => null)) as {
      success?: boolean; error?: string; data?: { hash?: string; status?: string };
    } | null;
    if (answer?.success && answer.data?.hash) {
      return { success: true, hash: answer.data.hash, status: answer.data.status ?? 'submitted' };
    }
    return failure(`${answer?.error ?? `relayer answered ${response.status}`} ${JSON.stringify(answer?.data ?? '')}`);
  };
}

/** Answers that mean the relayer itself failed, not the call. */
const DOWN = /relayer answered (5\d\d|429)|fetch failed|network|timed? ?out|abort/i;

/** Uses the backup when the first relayer is down. A call the network refused is never sent twice. */
export function withBackup(first: Relay, backup: Relay): Relay {
  return async (call) => {
    const result = await first(call).catch((e: unknown): RelayResult => ({ success: false, error: e instanceof Error ? e.message : String(e) }));
    if (result.success || result.code !== undefined || !DOWN.test(result.error)) return result;
    return backup(call);
  };
}

/** Pays from one local account. Calls wait for each other, so that their
 * sequence numbers stay in order. */
export function sponsorRelay(chain: Chain, sponsor: Keypair): Relay {
  let last: Promise<unknown> = Promise.resolve();
  const submit: Relay = async (call) => {
    try {
      const tx = await chain.server.prepareTransaction(chain.build(await chain.server.getAccount(sponsor.publicKey()), call));
      tx.sign(sponsor);
      const sent = await chain.server.sendTransaction(tx);
      if (sent.status !== 'PENDING') return failure(`not accepted: ${sent.status}`);
      const done = await chain.server.pollTransaction(sent.hash, { attempts: 60 });
      return done.status === 'SUCCESS'
        ? { success: true, hash: sent.hash, status: 'confirmed' }
        : failure(`${done.status}: ${sent.hash}`);
    } catch (e) {
      return failure(e instanceof Error ? e.message : String(e));
    }
  };
  return (call) => {
    const result = last.then(() => submit(call));
    last = result;
    return result;
  };
}

function failure(text: string): RelayResult {
  const known = registryError(text);
  return known
    ? { success: false, error: known.message, code: known.code }
    : { success: false, error: text.split('\n')[0]!.trim().slice(0, 300) };
}
