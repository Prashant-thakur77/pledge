// Pays network fees for people who have no XLM. The relay can choose what it
// pays for, but not what a user signs: every call carries the user's own
// authorization, which the relay cannot change.
import { type Keypair, rpc, xdr } from '@stellar/stellar-sdk';
import {
  type Refusal,
  codeOf as refusedOnLedger,
  meaningOf,
  refusalOf,
  signerOf,
  toHex,
  tokenMeaning,
  usedBefore,
} from '@pledge/sdk';
import { type Chain, type Submission, codeOf, invoke, readCall } from './chain.ts';
import type { Deployment } from './context.ts';
import { BadRequest } from './http.ts';

/** How a call ended that did not succeed. */
type Failure =
  /** The network ran the call and it failed, so sending it again unchanged is no use. `code` is the registry's. */
  | { why: 'refused'; code?: number }
  /** Its approval had already been used: another relayer got it through and could not say so. */
  | { why: 'earlier' }
  /** No ledger had taken the transaction `sent` in time. It may still go through. */
  | { why: 'pending'; sent: string }
  /** No clear answer came. The call may have been sent, so it may still go through. */
  | { why: 'lost' }
  /** The relayer takes no calls now, and did not send this one. */
  | { why: 'down' }
  /** The relayer did not send this call. */
  | { why: 'rejected' };
export type RelayResult =
  { success: true; hash: string; status: string } | ({ success: false; error: string } & Failure);
export type Relay = (call: Submission) => Promise<RelayResult>;

/** What to tell somebody who can watch the transaction for themselves: one that may still go through has not failed. */
export const onItsWay = (result: RelayResult): RelayResult =>
  !result.success && result.why === 'pending' ? { success: true, hash: result.sent, status: 'on its way' } : result;

/** Whether nothing of a call left. Whoever keeps count of money can then count it as still there. */
export const unsent = (r: RelayResult): boolean => !r.success && (r.why === 'down' || r.why === 'rejected');

/** A result as the service answers it. An approval that was used before is refused too: sending it again is no use either. */
export function asJson(result: RelayResult): object {
  if (result.success) return result;
  const { why, ...said } = result;
  return {
    ...said,
    ...((why === 'refused' || why === 'earlier') && { refused: true }),
    ...(why === 'earlier' && { earlier: true }),
  };
}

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
const VAULT_CALLS = ['deposit', 'redeem', 'finance', 'settle'] as const;
const NOTES_CALLS = ['issue'] as const;
/** Calls on the cover pool. Some calls here need no signature (`finance`, `settle`, `end`), but each succeeds only once
 * after something about the invoice changed. The registry's `bump` and the passport's `observe` are not paid for: anyone could repeat them forever at the
 * relay's cost. The service makes the passport's readings itself. */
const COVER_CALLS = ['buy', 'claim', 'end', 'deposit', 'redeem'] as const;
/** Calls on the example lending apps. */
const LENDER_CALLS = ['sell', 'pay', 'settle', 'buy_back'] as const;
/** The only calls that need nobody's signature. A call without one is otherwise a mistake, or an attempt to use the
 * relay's own account. */
const UNSIGNED = new Set(['finance', 'settle', 'end']);
/** Calls on a note, which the factory deploys for each invoice, so only its code identifies it. */
const NOTE_CALLS = new Set(['transfer', 'redeem']);

/** What the relay pays for on this deployment. */
export function policyOf(d: Deployment): RelayPolicy {
  const contracts: Record<string, readonly string[]> = {};
  if (d.vault) contracts[d.vault] = VAULT_CALLS;
  if (d.notes) contracts[d.notes] = NOTES_CALLS;
  if (d.cover) contracts[d.cover] = COVER_CALLS;
  for (const app of Object.values(d.lenders ?? {}).flat()) contracts[app] = LENDER_CALLS;
  return {
    registry: d.registry,
    tokens: Object.values(d.tokens),
    accountWasm: d.smart_account?.wasm_hash,
    contracts,
  };
}

/** What is wrong with the signatures of a call, whichever contract it is for. */
function misSigned({ auth }: Submission): string | undefined {
  if (auth.length > 4) return 'Too many signatures.';
  // Source credentials would act as the relay's own account.
  return auth.some((a) => signerOf(a) === undefined) ? 'Every signature must name its account.' : undefined;
}

/** Says why the relay will not pay for a call, or nothing if it will. */
export function refusedBy(policy: RelayPolicy, { func, auth }: Submission): string | undefined {
  const wrong = misSigned({ func, auth });
  if (wrong) return wrong;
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

/** Whether a call is a signed one on a note of ours. Anyone can deploy the code of a note, but only the factory's own notes are in its list. */
export async function isNoteCall(
  chain: Pick<Chain, 'server' | 'read'>,
  { notes, note_wasm_hash }: Deployment,
  { func, auth }: Submission,
): Promise<boolean> {
  const call = readCall(func);
  if (!call || !NOTE_CALLS.has(call.fn) || !auth.length || !notes || !note_wasm_hash) return false;
  if (misSigned({ func, auth })) return false;
  if ((await codeOf(chain, call.contract)) !== note_wasm_hash) return false;
  const invoice = xdr.ScVal.scvBytes(Buffer.from(await chain.read<Uint8Array>(invoke(call.contract, 'invoice'))));
  return (await chain.read<string | undefined>(invoke(notes, 'note_of', invoice))) === call.contract;
}

export function parseSubmission(body: unknown): Submission {
  const { func, auth } = (body ?? {}) as { func?: unknown; auth?: unknown };
  if (typeof func !== 'string' || !Array.isArray(auth) || !auth.every((a) => typeof a === 'string'))
    throw new BadRequest('expected { func, auth }');
  try {
    return {
      func: xdr.HostFunction.fromXdr(func, 'base64'),
      auth: auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, 'base64')),
    };
  } catch (e) {
    throw new BadRequest((e as Error).message);
  }
}

const EARLIER: RelayResult = {
  success: false,
  why: 'earlier',
  error: 'This approval was used a moment ago, so the call most likely went through.',
};
const MAY_STILL_COME = 'The network has not confirmed this call yet. It may still go through.';
const firstLine = (text: string) => text.split('\n')[0]!.trim().slice(0, 300);
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A contract's refusal in words. Every contract numbers its errors itself, so a number means nothing until it is clear whose it is. */
function refused(func: xdr.HostFunction, code: number, by?: string): RelayResult {
  const call = readCall(func);
  // Without the contract's name, a number that a token uses too stays a number. Before anyone signs, a simulation has already given the exact reason.
  const own = by === undefined ? !tokenMeaning(code) : by === call?.contract;
  const known = own && REGISTRY_CALLS.has(call?.fn ?? '') ? meaningOf(code) : undefined;
  if (known) return { success: false, why: 'refused', error: known.message, code: known.code };
  const token = by !== undefined && !own ? tokenMeaning(code) : undefined;
  return { success: false, why: 'refused', error: token ?? `The contract refused this call with its error ${code}.` };
}

/** The network's no in the text of an error, if it holds one. */
function refusalIn(text: string, func: xdr.HostFunction): RelayResult | undefined {
  if (/Error\(Auth, ExistingValue\)/.test(text)) return EARLIER;
  const code = /Error\(Contract, #(\d+)\)/.exec(text)?.[1];
  if (code) return refused(func, Number(code));
  return /HostError/.test(text) ? { success: false, why: 'refused', error: firstLine(text) } : undefined;
}

/** Codes of the hosted relayer that say more than the HTTP status does. */
const SAID: { [code: string]: 'refused' | 'lost' | 'down' } = {
  POOL_CAPACITY: 'down',
  WAIT_TIMEOUT: 'lost',
  ONCHAIN_FAILED: 'refused',
};
/** Turned away at the door: no key, no credit, or too many calls. */
const NOT_TAKEN = [401, 402, 403, 429];
/** Whether the relayer turned a call away, or may have sent it. Only one that gives a reason has looked at the call. */
const judged = (status: number, reason?: string) =>
  status < 400 || status === 408 || status >= 500
    ? 'lost'
    : NOT_TAKEN.includes(status) || !reason
      ? 'down'
      : 'rejected';

/** Sends through a hosted relayer, which owns the fee-paying accounts. */
export function channelsRelay(url: string, apiKey: string): Relay {
  return async ({ func, auth }) => {
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ params: { func: func.toXdr('base64'), auth: auth.map((a) => a.toXdr('base64')) } }),
        signal: AbortSignal.timeout(90_000),
      });
    } catch (e) {
      return { success: false, why: 'lost', error: messageOf(e) };
    }
    const { status } = response;
    const answer = (await response.json().catch(() => null)) as {
      success?: boolean;
      error?: string;
      data?: { hash?: string; status?: string; code?: string };
    } | null;
    if (answer?.success && answer.data?.hash)
      return { success: true, hash: answer.data.hash, status: answer.data.status ?? 'submitted' };
    // The network's own words can be in the details, which are not for the reader.
    const refusal = refusalIn(`${answer?.error} ${JSON.stringify(answer?.data)}`, func);
    if (refusal) return refusal;
    return {
      success: false,
      why: SAID[answer?.data?.code ?? ''] ?? judged(status, answer?.error),
      error: firstLine(answer?.error ?? `relayer answered ${status}`),
    };
  };
}

/** Whether a second try of a call that went through is refused for its used approval, and not for what the first try did. */
const signedFirst = ({ func, auth }: Submission) => {
  const fn = readCall(func)?.fn;
  // The example lending app looks for the deal first. A second account at one address is refused for being there.
  return auth.length > 0 && fn !== undefined && fn !== 'buy_back';
};

/**
 * Uses the backup when the first relayer takes no calls or gives no clear answer. A call that the network refused is
 * never sent twice. One that the first relayer sent without saying so cannot go through twice either: both send the
 * same approvals, and the network takes each of those once. But as long as it may still come, nobody may sign another.
 */
export function withBackup(first: Relay, backup: Relay): Relay {
  return async (call) => {
    const result = await first(call).catch((e): RelayResult => ({ success: false, why: 'lost', error: messageOf(e) }));
    if (result.success || (result.why !== 'down' && result.why !== 'lost')) return result;
    const second = await backup(call);
    const open = unsent(second) || (!second.success && second.why === 'refused' && !signedFirst(call));
    return result.why === 'lost' && open ? { success: false, why: 'lost', error: MAY_STILL_COME } : second;
  };
}

/** Longer than any call that still runs: polling alone ends after a minute, and a call may be sent three times. */
const TURN = 100_000;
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

/** Times a call is sent while another transaction of the same account is in its way. */
const TRIES = 3;

/**
 * Pays from one local account. Calls wait for each other, so that their sequence numbers stay in order. Another copy of
 * the service may use the account at the same moment, or an old transaction may still land: then the network turns this
 * one away, and it is made again with the next number after `pause`, about one ledger.
 */
export function sponsorRelay(chain: Chain, sponsor: Keypair, pause = 6_000): Relay {
  /** Sends a call once. Nothing comes back when another transaction was in its way. */
  const send = async (call: Submission): Promise<RelayResult | undefined> => {
    let sending = false;
    try {
      const tx = await chain.server.prepareTransaction(
        chain.build(await chain.server.getAccount(sponsor.publicKey()), call),
      );
      // The network fills in what a call without signatures would need. That must never be the sponsor's own approval.
      if (
        tx.operations.some((op) => op.type === 'invokeHostFunction' && op.auth?.some((a) => signerOf(a) === undefined))
      )
        return { success: false, why: 'rejected', error: 'This call needs the signature of the account it acts for.' };
      tx.sign(sponsor);
      sending = true;
      const sent = await chain.server.sendTransaction(tx);
      if (sent.status === 'TRY_AGAIN_LATER' || sent.errorResult?.result.type === 'txBadSeq') return undefined;
      if (sent.status === 'ERROR')
        return {
          success: false,
          why: 'rejected',
          error: `not accepted: ${sent.errorResult?.result.type ?? sent.status}`,
        };
      // A duplicate is a transaction that the network already has.
      return await outcome(call, sent.hash);
    } catch (e) {
      const text = messageOf(e);
      // A lost answer does not say whether the network took the transaction.
      if (sending) return { success: false, why: 'lost', error: MAY_STILL_COME };
      return refusalIn(text, call.func) ?? { success: false, why: 'down', error: firstLine(text) };
    }
  };

  /** Waits for the ledger, and reads from it why a call failed that had passed its simulation: somebody else was faster, as a rule. */
  const outcome = async (call: Submission, hash: string): Promise<RelayResult> => {
    const done = await chain.server.pollTransaction(hash, { attempts: 60 }).catch(() => undefined);
    if (!done || done.status === 'NOT_FOUND')
      return { success: false, why: 'pending', error: MAY_STILL_COME, sent: hash };
    if (done.status === 'SUCCESS') return { success: true, hash, status: 'confirmed' };
    if (usedBefore(done)) return EARLIER;
    let reason: Refusal | undefined = refusedOnLedger(done);
    if (!reason) {
      // Not every server keeps the events. What refused the call then refuses it now.
      const sim = await chain.simulate(call.func, call.auth).catch(() => undefined);
      if (sim && rpc.Api.isSimulationError(sim)) {
        if (refusalIn(sim.error, call.func) === EARLIER) return EARLIER;
        reason = refusalOf(sim);
      }
    }
    return reason
      ? refused(call.func, reason.code, reason.contract)
      : { success: false, why: 'refused', error: `The network did not confirm the call (${done.status}).` };
  };

  return inTurn(async (call) => {
    for (let tries = 1; ; tries++) {
      const result = await send(call);
      if (result) return result;
      if (tries === TRIES)
        return { success: false, why: 'down', error: 'The account that pays the fees is busy. Try again in a minute.' };
      await new Promise((done) => setTimeout(done, pause));
    }
  });
}
