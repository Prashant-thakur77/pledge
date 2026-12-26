'use client';
import { useCallback, useEffect, useState } from 'react';
import { Status } from '@pledge/sdk';
import { askAgain } from '@pledge/wallet';
import { plain } from './plain';

/** An invoice as the index has it. Amounts are decimal strings. */
export interface Row {
  key: string;
  seller: string;
  level: number;
  jurisdiction: number;
  face: string;
  currency: string;
  test_key: number;
  status: number;
  offered: number;
  owner: string | null;
  token: string | null;
  advance: string;
  owed: string;
  paid: string;
  /** 1 if the financier pays the seller outside the register. The contract only says so in an event, so it is `null` until the index has it. */
  external: number | null;
  registered_at: string;
  buyer_ref: string | null;
  issued: number | null;
  due: number | null;
  /** Another one whenever something has happened to the invoice. */
  last_event?: string;
}
/** Taken by a financier, and not paid in full. */
export const isHeld = ({ status }: Pick<Row, 'status'>) => status === Status.Pledged || status === Status.PartiallyPaid;
/** Past its due date, and still with a financier or on offer to one. */
export const isLate = (r: Pick<Row, 'status' | 'due' | 'offered'>) =>
  (isHeld(r) || (r.status === Status.Registered && r.offered > 0)) && !!r.due && r.due * 1000 < Date.now();
export interface TimelineEvent {
  id: string;
  type: string;
  tx: string;
  ledger: number;
  at: string;
  data: Record<string, string | number | boolean | null>;
}
/** The contract announces that it closed an invoice before the payment that closed it. Readers expect the payment first. */
export const inOrder = (events: TimelineEvent[]) =>
  events.map((e, i) => {
    const [before, after] = [events[i - 1], events[i + 1]];
    if (e.type === 'closed' && after?.type === 'paid' && after.tx === e.tx) return after;
    return e.type === 'paid' && before?.type === 'closed' && before.tx === e.tx ? before : e;
  });
/** Another invoice that may stand for the same sale. */
export interface Similar {
  key: string;
  status: number;
  level: number;
  why: 'same_buyer_and_day' | 'other_proof';
}
export interface Blocked {
  at: string;
  fn: string;
  code: number;
  name: string;
  message: string;
  key: string | null;
}

/** How many invoices of one account a desk lists. */
export const LISTED = 50;

export class ServiceError extends Error {
  override name = 'ServiceError';
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Answers that the service had kept from before, because its index did not answer. */
const old = new WeakSet<object>();
export const isOld = (answer: unknown): boolean => typeof answer === 'object' && !!answer && old.has(answer);

async function read<T>(path: string): Promise<T> {
  const r = await fetch(path, { signal: AbortSignal.timeout(30_000) });
  // An error page is not JSON.
  const body = (await r.json().catch(() => undefined)) as (T & { error?: string }) | undefined;
  if (!r.ok || !body)
    // Half an answer counts as a broken gateway, so that it is asked for again.
    throw new ServiceError(
      body?.error ?? 'The service is not answering. Try again in a minute.',
      r.ok ? 502 : r.status,
    );
  if (r.headers.get('x-kept')) old.add(body);
  return body;
}

export const get = <T>(path: string): Promise<T> => askAgain(() => read<T>(path));

/** Whether the register has this invoice. Only its own "no" counts: anything else throws. */
export const isRegistered = (key: string): Promise<boolean> =>
  get(`/api/records/${key}`).then(
    () => true,
    (e: unknown) => {
      if (e instanceof ServiceError && e.status === 404) return false;
      throw e;
    },
  );

/** Loads from the API and again every `seconds`, or when asked to. */
export function useApi<T>(path: string | undefined, seconds = 10) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const load = useCallback(async () => {
    if (!path) return;
    try {
      setData(await get<T>(path));
      setError(undefined);
    } catch (e) {
      setError(plain(e));
    }
  }, [path]);
  useEffect(() => {
    setData(undefined);
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, seconds * 1000);
    return () => clearInterval(timer);
  }, [load, seconds]);
  return { data, error, reload: load };
}
