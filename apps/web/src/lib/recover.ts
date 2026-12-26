// What to do when a server is a ledger behind, or when the answer to a step got lost on its way.
import { type ErrorCode, fromHex, toHex } from '@pledge/sdk';
import { CallError, type Sent } from '@pledge/wallet';
import { scValToNative } from '@stellar/stellar-sdk';
import type { InvoiceRecord, Receipt } from './contract';
import { plain } from './plain';
import { type TimelineEvent, get } from './records';
import { type Session, refusedBy } from './session';

export const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Does the work again while the answer is one of `late`: refusals that only mean that one server has not seen the last step yet. */
export async function patiently<T>(late: ErrorCode[], work: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await work();
    } catch (e) {
      if (tries === 5 || !(e instanceof CallError && late.includes(e.code as ErrorCode))) throw e;
      await pause(1200);
    }
  }
}

/** True if nobody said no and nobody said yes, so that the step may have gone through all the same. */
const unanswered = (e: unknown): boolean =>
  !refusedBy(e) && /^(No answer|The service is not)|may still go through|most likely went through/.test(plain(e));

/** For money that could be sent twice. If no answer came, the reader should look before sending it again. */
export async function lookFirst<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    if (!unanswered(e)) throw e;
    throw new Error(
      'We got no reply, and the money may have gone all the same. Look at your balance before you press again.',
      { cause: e },
    );
  }
}

/** Sends a call that an earlier try may have got through without an answer. The `refusal` it then meets is no failure if `through` finds its work on the ledger. */
export async function onceMore<T, D extends { value: T }>(
  refusal: number,
  through: () => Promise<D | undefined>,
  work: () => Promise<Sent<T>>,
): Promise<D | Sent<T>> {
  try {
    return await work();
  } catch (e) {
    const done = e instanceof CallError && e.code === refusal ? await through() : undefined;
    if (!done) throw e;
    return done;
  }
}

/**
 * A step after which the invoice leaves its list, and the button with it, so that nobody can press again. After a lost
 * answer the page itself looks whether the register shows the step. A second press that is refused looks once.
 */
export async function seenThrough<T>(
  s: Session,
  key: string,
  { shown, event }: { shown: (record: InvoiceRecord) => boolean; event: string },
  work: () => Promise<Sent<T>>,
): Promise<Sent<T>> {
  try {
    return await work();
  } catch (e) {
    const lost = unanswered(e);
    if (!lost && !refusedBy(e)) throw e;
    for (let left = lost ? 10 : 1; left; left--) {
      const record = await s.registry.record({ key: fromHex(key) }).then(
        ({ result }) => result,
        () => undefined,
      );
      const done = record && shown(record) && (await earlier<T>(s, fromHex(key), event));
      if (done) return done;
      if (left > 1) await pause(2_000);
    }
    throw e;
  }
}

/** The call behind the last `event` in an invoice's history, with what the contract gave back. */
export async function earlier<T>(s: Session, key: Uint8Array, event: string): Promise<Sent<T> | undefined> {
  for (let tries = 0; tries < 8; tries++) {
    // The history can be a few seconds behind the ledger.
    if (tries) await pause(1000);
    try {
      const { events = [] } = await get<{ events?: TimelineEvent[] }>(`/api/records/${toHex(key)}`);
      const hash = events.filter((e) => e.type === event).at(-1)?.tx;
      const done = hash && (await s.net.server.getTransaction(hash));
      if (done && done.status === 'SUCCESS' && done.returnValue)
        return { hash, value: scValToNative(done.returnValue) as T };
    } catch {
      /* No answer yet. */
    }
  }
  return undefined;
}

/**
 * The payment that `payer` made on an invoice after `before` had been paid, or `undefined` if others paid all of it, up
 * to the `total` that the ledger shows now. Throws if the history does not reach that far yet: nobody can tell then.
 */
export async function paymentBy(
  key: string,
  payer: string,
  before: bigint,
  total: bigint,
): Promise<Sent<bigint> | undefined> {
  for (let tries = 0; tries < 8; tries++) {
    if (tries) await pause(1000);
    const { events = [] } = await get<{ events?: TimelineEvent[] }>(`/api/records/${key}`).catch(() => ({
      events: [],
    }));
    const since = events.filter((e) => e.type === 'paid' && BigInt(String(e.data.total_paid)) > before);
    const own = since.findLast((e) => e.data.payer === payer);
    if (own) return { hash: own.tx, value: BigInt(String(own.data.amount)) };
    if (since.some((e) => BigInt(String(e.data.total_paid)) >= total)) return undefined;
  }
  throw new Error(
    'Someone paid on this invoice just now, and the service has not said who yet. Press again in a minute.',
  );
}

/** The sale of this invoice to `owner`, if an earlier try got through without an answer. */
export async function saleTo(s: Session, key: Uint8Array, owner: string): Promise<Sent<Receipt> | undefined> {
  const sale = await earlier<Receipt>(s, key, 'pledged');
  return sale?.value.owner === owner ? sale : undefined;
}
