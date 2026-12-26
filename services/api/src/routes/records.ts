// Invoices: lists of them, one with its history, and what a seller owes on paper that nobody has proven.
import { Level, Status } from '@pledge/sdk';
import type { Hono } from 'hono';
import { type Db, type Value, first } from '../db.ts';
import type { Event } from '../fold.ts';
import { BadRequest, NO_KEY, keyIn } from '../http.ts';
import type { DetailedRow, Late } from '../indexer.ts';
import type { Service } from '../service.ts';

const OPEN = [Status.Pledged, Status.PartiallyPaid, Status.Disputed];

/** The day of an invoice in India. Brazilian keys only tell the month, which is read as its first day. */
const dayOf = (r: DetailedRow) => (r.issued ? Math.floor((r.issued + 19_800) / 86_400) : undefined);

/**
 * Other invoices that could stand for the same sale. The contract accepts them,
 * because honest sellers have such pairs too, so this is only a hint.
 */
async function similar(db: Db, late: Late, r: DetailedRow) {
  const rows = await db.all<DetailedRow>(
    // The likeliest first, because anybody can register many weak look-alikes.
    'SELECT * FROM records WHERE seller = ? AND face = ? AND currency = ? AND key <> ? ORDER BY buyer_ref IS ? DESC, owner IS NULL LIMIT 50',
    r.seller,
    r.face,
    r.currency,
    r.key,
    r.buyer_ref,
  );
  const all = new Map([...rows, ...late.records.values()].map((o) => [o.key, late.records.get(o.key) ?? o]));
  return [...all.values()]
    .filter((o) => o.key !== r.key && o.seller === r.seller && o.face === r.face && o.currency === r.currency)
    .flatMap((o) => {
      const sameDay =
        o.buyer_ref !== null && o.buyer_ref === r.buyer_ref && dayOf(o) !== undefined && dayOf(o) === dayOf(r);
      const why = sameDay
        ? ('same_buyer_and_day' as const)
        : o.level !== r.level
          ? ('other_proof' as const)
          : undefined;
      return why ? [{ key: o.key, status: o.status, level: o.level, why }] : [];
    })
    .sort(
      (a, b) =>
        Number(b.why === 'same_buyer_and_day') - Number(a.why === 'same_buyer_and_day') ||
        Number(b.status > 0) - Number(a.status > 0),
    )
    .slice(0, 5);
}

/** What a list was asked for. Words the service does not know make no difference, so they cannot make it read the table again. */
interface Listing {
  limit: number;
  seller?: string;
  owner?: string;
  statuses: number[];
  offered: boolean;
  visitors: boolean;
  /** Where to go on: many invoices can have the same time, so the last one seen counts too. */
  before?: { time: string; key: string };
  buyer?: string;
  buyer_ref?: string;
}
/** Whether a switch in an address is on. `offered=0` says that it is not. */
const isOn = (switched: string | undefined) => !!switched && !/^(0|false|no)$/i.test(switched);
function listing(q: Record<string, string | undefined>): Listing {
  const before = q.before
    ? /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)(?:,([0-9a-f]{64}))?$/.exec(q.before)
    : undefined;
  if (before === null)
    throw new BadRequest(
      'before is a time such as 2026-12-24T10:00:00Z, and may name the last invoice seen: 2026-12-24T10:00:00Z,<key>',
    );
  const known = Object.values(Status) as (string | number)[];
  return {
    limit: Math.min(Math.max(Math.trunc(Number(q.limit)) || 25, 1), 100),
    seller: q.seller || undefined,
    owner: q.owner || undefined,
    // A state that does not exist still asks for something: nothing has it. Neither has a blank, which would read as 0.
    statuses: q.status
      ? [
          ...new Set(
            q.status.split(',').map((s) => {
              const n = s.trim() ? Number(s) : -1;
              return known.includes(n) ? n : -1;
            }),
          ),
        ].sort()
      : [],
    offered: isOn(q.offered),
    visitors: isOn(q.visitors),
    before: before && { time: before[1]!, key: before[2] ?? '' },
    buyer: q.buyer || undefined,
    buyer_ref: q.buyer ? q.buyer_ref || undefined : undefined,
  };
}
/** Whether `a` comes later than `b`, and so before it in a list. */
const after = (a: { time: string; key: string }, b: { time: string; key: string }) =>
  a.time > b.time || (a.time === b.time && a.key > b.key);
const nameOf = (l: Listing) => `records ${JSON.stringify(l)}`;

export function records(app: Hono, { limited, fresh, remember, remembered, orKept, rowOf, notYet }: Service) {
  app.get(
    '/api/records',
    limited('read'),
    orKept(
      (c) => nameOf(listing(c.req.query())),
      async (c) => {
        const asked = listing(c.req.query());
        const { limit, seller, owner, statuses, offered, visitors, before, buyer, buyer_ref } = asked;
        const { db, late, deployment, changed } = await fresh(c, Boolean(seller || owner || buyer || offered));
        const name = nameOf(asked);
        const kept = remembered(name, changed);
        if (kept) return c.json(kept);
        const where: string[] = [];
        const args: Value[] = [];
        const match = (sql: string, ...values: Value[]) => {
          where.push(sql);
          args.push(...values);
        };
        // A `+` keeps SQLite from choosing the index of that column. The invoices of the visitors, or of one account, are the smaller part.
        const one = Boolean(seller || owner || buyer);
        const only = visitors || one ? '+' : '';
        if (visitors) match('load = 0');
        if (seller) match('seller = ?', seller);
        if (owner) match('owner = ?', owner);
        // A dispute stops the sale but keeps the offer, which counts again if the buyer turns out to be wrong.
        if (offered) match(`${only}offered = 1 AND +status = ${Status.Registered}`);
        if (before) match('(registered_at, key) < (?, ?)', before.time, before.key);
        // A buyer is named by a tax identifier linked to the account, or by the account itself.
        const buyers = buyer
          ? [
              buyer_ref,
              ...(await db.all<{ id: string }>('SELECT id FROM bindings WHERE account = ?', buyer)).map((b) => b.id),
              ...late.events
                .filter((e) => e.type === 'bound' && e.data.account === buyer)
                .map((e) => e.data.id as string),
            ]
          : undefined;
        if (buyers) match('buyer_ref IN (SELECT value FROM json_each(?))', JSON.stringify(buyers));
        // Each state has its own list, newest first, so no list is read further than it is shown. One account's are read once.
        const lists = !statuses.length ? [undefined] : one ? [statuses] : statuses.map((s) => [s]);
        const rows = (
          await Promise.all(
            lists.map((states) => {
              const all = states ? [...where, `${only}status IN (${states.map(() => '?').join()})`] : where;
              return db.all<DetailedRow>(
                `SELECT * FROM records ${all.length ? `WHERE ${all.join(' AND ')}` : ''} ORDER BY registered_at DESC, key DESC LIMIT ?`,
                ...args,
                ...(states ?? []),
                limit,
              );
            }),
          )
        ).flat();
        const wanted = (r: DetailedRow) =>
          (!seller || r.seller === seller) &&
          (!owner || r.owner === owner) &&
          (!statuses.length || statuses.includes(r.status)) &&
          (!offered || (r.offered === 1 && r.status === Status.Registered)) &&
          !(visitors && deployment.load_test_sellers?.includes(r.seller)) &&
          (!before || after(before, { time: r.registered_at, key: r.key })) &&
          (!buyers || buyers.includes(r.buyer_ref ?? undefined));
        const found = [...[...late.records.values()].filter(wanted), ...rows.filter((r) => !late.records.has(r.key))]
          .sort((a, b) =>
            after({ time: a.registered_at, key: a.key }, { time: b.registered_at, key: b.key }) ? -1 : 1,
          )
          .slice(0, limit);
        if (changed !== undefined) remember(c, name, changed, { records: found });
        return c.json({ records: found });
      },
    ),
  );

  app.get('/api/records/:key', limited('read'), async (c) => {
    const key = keyIn(c);
    if (!key) return c.json(NO_KEY, 400);
    const ctx = await fresh(c);
    const { db, late } = ctx;
    const record = await rowOf(ctx, key);
    if (!record) return notYet(c, ctx, key);
    const events = await db.all<Omit<Event, 'data'> & { data: string }>(
      'SELECT * FROM events WHERE key = ? ORDER BY id',
      key,
    );
    const refused = await first<{ n: number }>(db, 'SELECT count(*) AS n FROM blocked WHERE key = ?', key);
    return c.json({
      record,
      events: [...events.map((e) => ({ ...e, data: JSON.parse(e.data) })), ...late.events.filter((e) => e.key === key)],
      refused: refused!.n,
      similar: await similar(db, late, record),
    });
  });

  app.get('/api/seller/:account/exposure', limited('read'), async (c) => {
    const { db, late } = await fresh(c);
    const seller = c.req.param('account') ?? '';
    const rows = [
      ...(
        await db.all<{ key: string; currency: string; face: string }>(
          `SELECT key, currency, face FROM records WHERE seller = ? AND level <= ? AND status IN (${OPEN.join()}) AND owner IS NOT NULL`,
          seller,
          Level.IssuerSigned,
        )
      ).filter((r) => !late.records.has(r.key)),
      ...[...late.records.values()].filter(
        (r) => r.seller === seller && r.level <= Level.IssuerSigned && OPEN.includes(r.status) && r.owner,
      ),
    ];
    const exposure: { [currency: string]: string } = {};
    for (const r of rows) exposure[r.currency] = String(BigInt(exposure[r.currency] ?? 0) + BigInt(r.face));
    return c.json({ seller, exposure });
  });
}
