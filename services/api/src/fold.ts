// Rebuilds an invoice from its events. Pure, so that replaying a page of
// events twice, or in two workers at once, gives the same answer.
import { Status } from '@pledge/sdk';

/** A value as the RPC writes it with `xdrFormat: "json"`. */
export type ScJson =
  | { symbol: string }
  | { string: string }
  | { bytes: string }
  | { address: string }
  | { bool: boolean }
  | { u32: number }
  | { i32: number }
  | { u64: string | number }
  | { i64: string | number }
  | { u128: string }
  | { i128: string }
  | { vec: ScJson[] }
  | { map: { key: ScJson; val: ScJson }[] }
  | 'void';

export type Plain = string | number | boolean | null | Plain[] | { [name: string]: Plain };

export function plain(v: ScJson): Plain {
  if (v === 'void') return null;
  const [[kind, value]] = Object.entries(v) as [[string, unknown]];
  if (kind === 'map') {
    return Object.fromEntries(
      (value as { key: ScJson; val: ScJson }[]).map((e) => [String(plain(e.key)), plain(e.val)]),
    );
  }
  if (kind === 'vec') return (value as ScJson[]).map(plain);
  if (['u64', 'i64', 'u128', 'i128'].includes(kind)) return String(value);
  return value as Plain;
}

export interface Event {
  id: string;
  type: string;
  key: string | null;
  tx: string;
  ledger: number;
  at: string;
  data: { [name: string]: Plain };
}

export interface RecordRow {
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
  external: number;
  registered_at: string;
  last_event: string;
}

/** Topics after the first, by event type. */
export const TOPICS: { [type: string]: string[] } = {
  registered: ['key', 'seller'],
  asked: ['key'],
  pledged: ['key', 'owner'],
  paid: ['key', 'owner'],
  transferred: ['key'],
  closed: ['key'],
  contested: ['key'],
  resolved: ['key'],
  bound: ['id'],
  proposed: ['id'],
  executed: ['id'],
  key_revoked: ['kid'],
};

export interface RpcEvent {
  id: string;
  ledger: number;
  ledgerClosedAt: string;
  txHash: string;
  topicJson: ScJson[];
  valueJson: ScJson;
}

export function readEvent(e: RpcEvent): Event | undefined {
  const [type, ...topics] = e.topicJson.map(plain);
  const names = TOPICS[String(type)];
  if (!names) return undefined;
  const value = plain(e.valueJson);
  const data = { ...(value && typeof value === 'object' && !Array.isArray(value) ? value : {}) };
  names.forEach((name, i) => {
    data[name] = topics[i] ?? null;
  });
  const { key = null, ...rest } = data;
  return {
    id: e.id,
    type: String(type),
    key: key as string | null,
    tx: e.txHash,
    ledger: e.ledger,
    at: e.ledgerClosedAt,
    data: rest,
  };
}

/** Applies the events of one invoice, oldest first. */
export function fold(events: Event[]): RecordRow | undefined {
  let r: RecordRow | undefined;
  for (const { type, key, at, id, data: d } of events) {
    if (type === 'registered') {
      r = {
        key: key!,
        seller: d.seller as string,
        level: d.level as number,
        jurisdiction: d.jurisdiction as number,
        face: d.face as string,
        currency: d.currency as string,
        test_key: Number(d.test_key),
        status: Status.Registered,
        offered: 0,
        owner: null,
        token: null,
        advance: '0',
        owed: '0',
        paid: '0',
        external: 0,
        registered_at: at,
        last_event: id,
      };
      continue;
    }
    // History from before this service started: the invoice is not shown.
    if (!r) return undefined;
    r.last_event = id;
    switch (type) {
      case 'asked':
        r.offered = Number(d.open);
        break;
      case 'pledged':
        Object.assign(r, {
          status: Status.Pledged,
          offered: 0,
          owner: d.owner,
          token: d.token,
          advance: d.advance,
          owed: d.owed,
          external: Number(d.external),
        });
        break;
      case 'paid':
        r.paid = d.total_paid as string;
        r.status = BigInt(r.paid) >= BigInt(r.owed) ? Status.Paid : Status.PartiallyPaid;
        break;
      case 'transferred':
        r.owner = d.to as string;
        break;
      case 'contested':
        r.status = Status.Disputed;
        break;
      case 'closed':
        r.offered = 0;
        r.status = d.status as number;
        break;
      case 'resolved':
        r.status = d.status as number;
        break;
    }
  }
  return r;
}
