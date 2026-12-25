// Pays network fees for people who have no XLM. The relay can choose what it
// pays for, but not what a user signs: every call carries the user's own
// authorization, which the relay cannot change.
import { Keypair, xdr } from '@stellar/stellar-sdk';
import { meaningOf, toHex, tokenMeaning } from '@pledge/sdk';
import { type Chain, type Submission, readCall, signerOf } from './chain.ts';

/** `refused` means that the network ran the call and it failed, so sending it again unchanged is no use.
 * `earlier` means that its approval had already been used: another relayer got it through and could not say so.
 * `sent` is a transaction that no ledger had taken in time. It may still go through. */
export type RelayResult =
  | { success: true; hash: string; status: string }
  | { success: false; error: string; code?: number; refused?: true; earlier?: true; sent?: string };

/** What to tell somebody who can watch the transaction for themselves: one that may still go through has not failed. */
export const onItsWay = (result: RelayResult): RelayResult =>
  !result.success && result.sent ? { success: true, hash: result.sent, status: 'on its way' } : result;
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
  'register',
  'ack',
  'bind',
  'ask',
  'pledge',
  'lock',
  'pay',
  'transfer_pledge',
  'release',
  'cancel',
  'dispute',
]);
/** Calls on the vault and the notes factory. */
export const VAULT_CALLS = ['deposit', 'redeem', 'finance', 'settle'] as const;
export const NOTES_CALLS = ['issue'] as const;
/** Calls on the cover pool. Some calls here need no signature (`finance`, `settle`, `end`), but each succeeds only once
 * after something about the invoice changed. The registry's `bump` and the passport's `observe` are not paid for: anyone could repeat them forever at the
 * relay's cost. The service makes the passport's readings itself. */
export const COVER_CALLS = ['buy', 'claim', 'end', 'deposit', 'redeem'] as const;
/** Calls on the example lending apps. */
export const LENDER_CALLS = ['sell', 'pay', 'settle', 'buy_back'] as const;
/** The only calls that need nobody's signature. A call without one is otherwise a mistake, or an attempt to use the
 * relay's own account. */
const UNSIGNED = new Set(['finance', 'settle', 'end']);
/** Calls on a note, which the factory deploys for each invoice, so only its code identifies it. */
export const NOTE_CALLS = new Set(['transfer', 'redeem']);

/** Says why the relay will not pay for a call, or nothing if it will. */
export function refusedBy(policy: RelayPolicy, { func, auth }: Submission): string | undefined {
  if (auth.length > 4) return 'Too many signatures.';
  // Source credentials would act as the relay's own account.
  if (auth.some((a) => signerOf(a) === undefined)) return 'Every signature must name its account.';
  if (func.type === 'hostFunctionTypeCreateContractV2') {
    const code = func.createContractV2.executable;
    const allowed = code.type === 'contractExecutableWasm' && toHex(code.wasmHash.value) === policy.accountWasm;
    return allowed ? undefined : 'Only passkey accounts can be created here.';
  }
  const call = readCall(func);
  if (!call) return 'This service only pays for contract calls.';
  if (auth.length === 0 && !UNSIGNED.has(call.fn)) return 'This call needs the signature of the account it acts for.';
  if (call.contract === policy.registry && REGISTRY_CALLS.has(call.fn)) return undefined;
  if (policy.tokens.includes(call.contract) && call.fn === 'transfer') return undefined;
  if (policy.contracts?.[call.contract]?.includes(call.fn)) return undefined;
  return 'This service only pays for calls to the register, its tokens, and the contracts of this project that build on it.';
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
      success?: boolean;
      error?: string;
      data?: { hash?: string; status?: string };
    } | null;
    if (answer?.success && answer.data?.hash) {
      return { success: true, hash: answer.data.hash, status: answer.data.status ?? 'submitted' };
    }
    return failure(
      `${answer?.error ?? `relayer answered ${response.status}`} ${JSON.stringify(answer?.data ?? '')}`,
      func,
    );
  };
}

/** Answers that mean the relayer itself failed, not the call. */
const DOWN = /relayer answered (5\d\d|429)|fetch failed|network|timed? ?out|abort/i;

/** Uses the backup when the first relayer is down. A call the network refused is never sent twice. */
export function withBackup(first: Relay, backup: Relay): Relay {
  return async (call) => {
    const result = await first(call).catch((e: unknown): RelayResult => ({
      success: false,
      error: e instanceof Error ? e.message : String(e),
    }));
    if (result.success || result.refused || !DOWN.test(result.error)) return result;
    return backup(call);
  };
}

/** Longer than any call that still runs: polling alone ends after a minute. */
const TURN = 80_000;
interface Turn {
  done: Promise<unknown>;
  until: number;
}

/** Lets one piece of work run at a time. On a Worker, work can die with the request that began it and never
 * end, so the next one waits for its turn, but not for ever. */
export function inTurn<A, R>(work: (a: A) => Promise<R>, turn = TURN): (a: A) => Promise<R> {
  let last: Turn = { done: Promise.resolve(), until: 0 };
  return (a) => {
    const before = last;
    const mine: Turn = { done: Promise.resolve(), until: Math.max(before.until, Date.now()) + turn };
    const run = async () => {
      let ended = false;
      const end = before.done.then(
        () => {
          ended = true;
        },
        () => {
          ended = true;
        },
      );
      // The one before sets its own limit anew when it starts, so look again now and then. The timer must be this
      // request's own, because a dead request's timers never ring.
      while (!ended && Date.now() < before.until) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          end,
          new Promise((ring) => {
            timer = setTimeout(ring, 1_000);
          }),
        ]);
        clearTimeout(timer);
      }
      mine.until = Date.now() + turn;
      return work(a);
    };
    const result = run();
    mine.done = result;
    last = mine;
    return result;
  };
}

/** Pays from one local account. Calls wait for each other, so that their
 * sequence numbers stay in order. */
export function sponsorRelay(chain: Chain, sponsor: Keypair): Relay {
  const submit: Relay = async (call) => {
    try {
      const tx = await chain.server.prepareTransaction(
        chain.build(await chain.server.getAccount(sponsor.publicKey()), call),
      );
      // The network fills in what a call without signatures would need. That must never be the sponsor's own approval.
      if (
        tx.operations.some((op) => op.type === 'invokeHostFunction' && op.auth?.some((a) => signerOf(a) === undefined))
      ) {
        return { success: false, error: 'This call needs the signature of the account it acts for.' };
      }
      tx.sign(sponsor);
      const sent = await chain.server.sendTransaction(tx);
      if (sent.status !== 'PENDING') return failure(`not accepted: ${sent.status}`, call.func);
      const done = await chain.server.pollTransaction(sent.hash, { attempts: 60 });
      if (done.status === 'NOT_FOUND')
        return {
          success: false,
          error: 'The network has not confirmed this call yet. It may still go through.',
          sent: sent.hash,
        };
      return done.status === 'SUCCESS'
        ? { success: true, hash: sent.hash, status: 'confirmed' }
        : failure(`${done.status}: ${sent.hash}`, call.func);
    } catch (e) {
      return failure(e instanceof Error ? e.message : String(e), call.func);
    }
  };
  return inTurn(submit);
}

const failure = (text: string, func: xdr.HostFunction): RelayResult => {
  if (/Error\(Auth, ExistingValue\)/.test(text)) {
    return {
      success: false,
      refused: true,
      earlier: true,
      error: 'This approval was used a moment ago, so the call most likely went through.',
    };
  }
  const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
  if (code === undefined)
    return {
      success: false,
      error: text.split('\n')[0]!.trim().slice(0, 300),
      ...(/HostError|^FAILED/.test(text) && { refused: true }),
    };
  // The relayer's text does not say which contract refused, so a code that a token shares stays a number.
  // Before anyone signs, a simulation has already given the exact reason.
  const known =
    REGISTRY_CALLS.has(readCall(func)?.fn ?? '') && !tokenMeaning(Number(code)) ? meaningOf(Number(code)) : undefined;
  return known
    ? { success: false, error: known.message, code: known.code, refused: true }
    : { success: false, error: `The contract refused this call with its error ${code}.`, refused: true };
};
