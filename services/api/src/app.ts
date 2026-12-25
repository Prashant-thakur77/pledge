import { StrKey, xdr } from '@stellar/stellar-sdk';
import { type ErrorCode, Level, Status, accountRef, toHex } from '@pledge/sdk';
import { createHash } from 'node:crypto';
import { type Context as HttpContext, Hono } from 'hono';
import { cors } from 'hono/cors';
import { NoAnswer, address, codeOf, describeError, invoiceOf, invoke, readCall } from './chain.ts';
import type { Context } from './context.ts';
import { type Db, type Value, first } from './db.ts';
import { GIFT, GIFTS_PER_DAY, demoBind, demoFund, demoInvoice, demoOffer, offersOver, requestsOver } from './demo.ts';
import type { Event } from './fold.ts';
import { type DetailedRow, type Late, markLoadTests, readLate, sync } from './indexer.ts';
import { answer } from './paid.ts';
import {
  COVER_CALLS,
  LENDER_CALLS,
  NOTE_CALLS,
  NOTES_CALLS,
  VAULT_CALLS,
  onItsWay,
  parseSubmission,
  refusedBy,
} from './relay.ts';

/** How old the index may be before a reader waits for an update. */
const FRESH_MS = 4_000;
/** How long a reader waits for that update. It goes on without them. */
const PATIENCE_MS = 2_500;
/** The public totals read the whole table, so they are counted again this often at most. */
const COUNT_MS = 120_000;
const KEY = /^[0-9a-f]{64}$/;
/** The public log of refusals takes this many a day, whoever sends them. */
export const REFUSALS_PER_DAY = 500;
const OPEN = [Status.Pledged, Status.PartiallyPaid, Status.Disputed];

/** No invoice is due after this, in seconds. */
const YEAR_2100 = 4_102_444_800;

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

/** What each state of an invoice means for someone who wants to finance it. */
const STANDING: { [s in Status]: 'free' | 'taken' | 'disputed' | 'closed' } = {
  [Status.Registered]: 'free',
  [Status.Pledged]: 'taken',
  [Status.PartiallyPaid]: 'taken',
  [Status.Disputed]: 'disputed',
  [Status.Paid]: 'closed',
  [Status.Released]: 'closed',
  [Status.Cancelled]: 'closed',
};

type Make = (c: HttpContext) => Context;

/** Who a request is counted for. A home gets a whole block of IPv6 addresses, so those count by their first half. */
export function network(ip: string): string {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (v4 || !ip.includes(':')) return v4 ?? ip;
  const [head = '', tail] = ip.toLowerCase().split('::');
  const groups = (part = '') => part.split(':').filter(Boolean);
  const all =
    tail === undefined
      ? groups(head)
      : [
          ...groups(head),
          ...Array<string>(Math.max(8 - groups(head).length - groups(tail).length, 0)).fill('0'),
          ...groups(tail),
        ];
  return all
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':');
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
function listing(q: Record<string, string | undefined>): Listing {
  const before = q.before
    ? /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)(?:,([0-9a-f]{64}))?$/.exec(q.before)
    : undefined;
  if (before === null)
    throw new TypeError(
      'before is a time such as 2026-12-24T10:00:00Z, and may name the last invoice seen: 2026-12-24T10:00:00Z,<key>',
    );
  const known = Object.values(Status) as (string | number)[];
  return {
    limit: Math.min(Math.max(Math.trunc(Number(q.limit)) || 25, 1), 100),
    seller: q.seller || undefined,
    owner: q.owner || undefined,
    // A state that does not exist still asks for something: nothing has it.
    statuses: q.status
      ? [
          ...new Set(
            q.status
              .split(',')
              .map(Number)
              .map((n) => (known.includes(n) ? n : -1)),
          ),
        ].sort()
      : [],
    offered: Boolean(q.offered),
    visitors: Boolean(q.visitors),
    before: before && { time: before[1]!, key: before[2] ?? '' },
    buyer: q.buyer || undefined,
    buyer_ref: q.buyer ? q.buyer_ref || undefined : undefined,
  };
}
/** Whether `a` comes later than `b`, and so before it in a list. */
const after = (a: { time: string; key: string }, b: { time: string; key: string }) =>
  a.time > b.time || (a.time === b.time && a.key > b.key);
const nameOf = (l: Listing) => `records ${JSON.stringify(l)}`;

/** Lets work finish after the answer is sent. Only Workers have to be asked. */
function afterwards(c: HttpContext, work: Promise<unknown>) {
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    // Node finishes it anyway.
  }
}

/** Lets a payment finish when the visitor leaves before the answer, so that it neither stops halfway nor holds up the next one. */
function outlive<T>(c: HttpContext, work: Promise<T>): Promise<T> {
  afterwards(
    c,
    work.catch(() => undefined),
  );
  return work;
}

export function createApp(make: Make) {
  const app = new Hono();
  const visitor = (c: HttpContext) => network(c.req.header('cf-connecting-ip') ?? 'local');
  /** With `apart`, the calls are counted by themselves, so they do not use up what the visitor needs for others. */
  const limited =
    (kind: 'relay' | 'demo' | 'read', apart = '') =>
    async (c: HttpContext, next: () => Promise<void>) => {
      if (!(await make(c).allow(kind, apart + visitor(c))))
        return c.json({ error: 'Too many requests. Wait a minute.' }, 429);
      await next();
    };

  app.onError((e, c) => {
    if (e instanceof NoAnswer) {
      console.error(e);
      return c.json({ error: 'The Stellar network did not answer, so this is not known. Try again in a minute.' }, 503);
    }
    if (e instanceof TypeError || e instanceof SyntaxError || e.name === 'XdrError')
      return c.json({ error: e.message }, 400);
    console.error(e);
    return c.json({ error: 'Something went wrong here. Try again in a minute.' }, 500);
  });
  app.use('/api/*', cors({ origin: '*', allowMethods: ['GET'] }));

  let late: { value: Late; at: number } | undefined;
  /**
   * Answers built from the invoice table, kept until the indexer stores new events. The free database allows a few
   * million rows read a day, and every open desk asks again every few seconds.
   */
  const answers = new Map<string, { changed: string; body: unknown }>();
  let counted: { changed: string; at: number; body: object } | undefined;
  const remember = (c: HttpContext, url: string, changed: string, body: unknown) => {
    if (answers.size > 500) answers.clear();
    answers.set(url, { changed, body });
    const { kept } = make(c);
    if (kept)
      afterwards(
        c,
        kept.put(url, body).catch((e) => console.error(e)),
      );
    return body;
  };
  /** If the database fails, the last answer kept at the edge is better than an error. */
  const orKept =
    (key: (c: HttpContext) => string, handler: (c: HttpContext) => Promise<Response>) => async (c: HttpContext) => {
      try {
        return await handler(c);
      } catch (e) {
        const old = await make(c)
          .kept?.get(key(c))
          .catch(() => undefined);
        if (old === undefined) throw e;
        console.error(e);
        c.header('X-Kept', 'stale');
        return c.json(old as object);
      }
    };
  /** Brings the index up to date, unless someone just did. `late` holds what it could not store. */
  async function fresh(c: HttpContext, wait = true): Promise<Context & { late: Late; changed: string | undefined }> {
    const ctx = make(c);
    const last = await first<{ v: string }>(ctx.db, "SELECT v FROM meta WHERE k = 'synced_at'");
    // Another copy of the service has stored the ledger since, so what this one could not store is old.
    if (late && Number(last?.v ?? 0) > late.at) late = undefined;
    if (Date.now() - Number(last?.v ?? 0) > FRESH_MS) {
      // Old data is better than none when the RPC is down.
      const {
        db,
        rpc,
        deployment: { registry, ledger, load_test_sellers },
      } = ctx;
      const update = markLoadTests(db, load_test_sellers)
        .then(() => sync(db, rpc, registry, ledger))
        .then(
          () => {
            late = undefined;
          },
          async (e) => {
            console.error(e);
            if (late && Date.now() - late.at < FRESH_MS) return;
            late = { value: await readLate(db, rpc, registry), at: Date.now() };
          },
        )
        .catch((e) => console.error(e));
      afterwards(c, update);
      // Public totals may be a few seconds old; a visitor's own list waits for what they just did.
      if (wait) await Promise.race([update, new Promise((done) => setTimeout(done, PATIENCE_MS))]);
    }
    const pending = late?.value;
    const changed =
      pending && (pending.events.length || pending.records.size)
        ? undefined
        : ((await first<{ v: string }>(ctx.db, "SELECT v FROM meta WHERE k = 'changed'"))?.v ?? '0');
    return { ...ctx, late: pending ?? { events: [], records: new Map() }, changed };
  }

  app.get('/api/config', (c) => {
    const { deployment, rpcUrl, friendbot, demo } = make(c);
    return c.json({ ...deployment, rpc_url: rpcUrl, friendbot, demo: demo !== undefined });
  });

  app.get('/api/health', async (c) => {
    const { db } = make(c);
    const meta = await db.all<{ k: string; v: string }>("SELECT k, v FROM meta WHERE k IN ('cursor', 'synced_at')");
    return c.json({ ok: true, ...Object.fromEntries(meta.map((m) => [m.k, m.v])) });
  });

  // What the live demo has left to give: the test-USDC treasury, the capital of the cover pool and the vault.
  app.get('/api/status', limited('read'), async (c) => {
    const { db, chain, deployment, demo } = make(c);
    const { cover, vault } = deployment as { cover?: string; vault?: string };
    const read = (contract: string | undefined, fn: string, ...args: xdr.ScVal[]) =>
      contract ? chain.read<bigint>(invoke(contract, fn, ...args)).catch(() => null) : Promise.resolve(null);
    const today = new Date().toISOString().slice(0, 10);
    const [treasury, coverAssets, coverReserved, vaultAssets, gifts, meta] = await Promise.all([
      demo ? read(deployment.tokens.USDC, 'balance', address(demo.treasury.publicKey())) : Promise.resolve(null),
      read(cover, 'total_assets'),
      read(cover, 'reserved'),
      read(vault, 'total_assets'),
      first<{ n: number }>(db, 'SELECT count(*) AS n FROM faucet WHERE at > ?', today).catch(() => undefined),
      first<{ v: string }>(db, "SELECT v FROM meta WHERE k = 'synced_at'").catch(() => undefined),
    ]);
    return c.json(
      plain({
        treasury_usdc: treasury,
        gift_usdc: demo ? GIFT : null,
        gifts_today: gifts?.n ?? null,
        gifts_per_day: GIFTS_PER_DAY,
        cover_assets: coverAssets,
        cover_reserved: coverReserved,
        vault_assets: vaultAssets,
        synced_at: meta ? Number(meta.v) : null,
      }) as object,
    );
  });

  app.get(
    '/api/stats',
    limited('read'),
    orKept(
      () => 'stats',
      async (c) => {
        const { db, changed } = await fresh(c, false);
        type Counted = { changed: string; at: number; body: object };
        const current = (s: Counted | undefined) => s && (s.changed === changed || Date.now() - s.at < COUNT_MS);
        if (current(counted)) return c.json(counted!.body);
        const stored = await first<{ v: string }>(db, "SELECT v FROM meta WHERE k = 'stats'");
        const saved = stored && (JSON.parse(stored.v) as Counted);
        if (current(saved)) {
          counted = saved;
          return c.json(remember(c, 'stats', saved!.changed, saved!.body) as object);
        }
        // One pass over the table. Amounts stay text, because they can be wider than SQLite's integers.
        // An advance paid elsewhere is only what the financier says, so it does not count as money.
        const groups = await db.all<{
          level: number;
          status: number;
          test_key: number;
          load: number;
          seller: string;
          token: string | null;
          financed: number;
          n: number;
          advance: string;
          paid: string;
        }>(
          `SELECT level, status, test_key, load, seller, token, owner IS NOT NULL AS financed, count(*) AS n, group_concat(iif(external, '0', advance)) AS advance, group_concat(paid) AS paid
       FROM records GROUP BY level, status, test_key, load, seller, token, financed`,
        );
        const blocked = await db.all<{ code: ErrorCode; n: number }>(
          'SELECT code, count(*) AS n FROM blocked GROUP BY code ORDER BY n DESC',
        );
        const genuine = await db.all<{ key: string }>(
          `SELECT key FROM records WHERE level = ${Level.GovSigned} AND test_key = 0 ORDER BY registered_at LIMIT 3`,
        );
        const sum = (rows: { n: number }[]) => rows.reduce((n, g) => n + g.n, 0);
        const tally = (field: 'level' | 'status', names: object) =>
          Object.fromEntries(
            Object.entries(names)
              .filter(([, v]) => typeof v === 'number')
              .map(([name, v]) => [name, sum(groups.filter((g) => g[field] === v))]),
          );
        const financed = groups.filter((g) => g.financed);
        const total = (field: 'advance' | 'paid') => {
          const by: { [token: string]: string } = {};
          for (const g of financed)
            by[g.token!] = String(g[field].split(',').reduce((n, v) => n + BigInt(v), BigInt(by[g.token!] ?? 0)));
          return by;
        };
        const at = Date.now();
        const body = {
          invoices: sum(groups),
          sellers: new Set(groups.map((g) => g.seller)).size,
          financed: sum(financed),
          by_level: tally('level', Level),
          by_status: tally('status', Status),
          from_load_tests: sum(groups.filter((g) => g.load)),
          signed_by_a_government: genuine.map((r) => r.key),
          signed_by_test_key: sum(groups.filter((g) => g.test_key)),
          advanced: total('advance'),
          repaid: total('paid'),
          blocked: blocked.map((b) => ({ ...describeError(b.code), n: b.n })),
          counted_at: new Date(at).toISOString(),
        };
        if (changed !== undefined) {
          counted = { changed, at, body };
          remember(c, 'stats', changed, body);
          await db
            .batch([
              [
                "INSERT INTO meta VALUES ('stats', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v",
                JSON.stringify(counted),
              ],
            ])
            .catch((e) => console.error(e)); // The reader still gets the totals.
        }
        return c.json(body);
      },
    ),
  );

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
        const kept = answers.get(name);
        if (changed !== undefined && kept?.changed === changed) return c.json(kept.body as object);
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
        if (offered) match(`${only}offered = 1`);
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
          (!offered || r.offered === 1) &&
          !(visitors && deployment.load_test_sellers?.includes(r.seller)) &&
          (!before || after(before, { time: r.registered_at, key: r.key })) &&
          (!buyers || buyers.includes(r.buyer_ref ?? undefined));
        const records = [...[...late.records.values()].filter(wanted), ...rows.filter((r) => !late.records.has(r.key))]
          .sort((a, b) =>
            after({ time: a.registered_at, key: a.key }, { time: b.registered_at, key: b.key }) ? -1 : 1,
          )
          .slice(0, limit);
        if (changed !== undefined) remember(c, name, changed, { records });
        return c.json({ records });
      },
    ),
  );

  app.get('/api/records/:key', limited('read'), async (c) => {
    const key = (c.req.param('key') ?? '').toLowerCase();
    if (!KEY.test(key)) return c.json({ error: 'An invoice key has 64 hexadecimal characters.' }, 400);
    const { db, late, chain, deployment } = await fresh(c);
    const record = late.records.get(key) ?? (await first<DetailedRow>(db, 'SELECT * FROM records WHERE key = ?', key));
    if (!record) {
      // The index can trail the ledger by a few seconds. Ask the contract before saying no.
      const onChain = await chain.read<unknown>(
        invoke(deployment.registry, 'record', xdr.ScVal.scvBytes(Buffer.from(key, 'hex'))),
      );
      return onChain ? c.json({ pending: true }, 202) : c.json({ error: describeError(20).message }, 404);
    }
    const events = await db.all<Omit<Event, 'data'> & { data: string }>(
      'SELECT * FROM events WHERE key = ? ORDER BY id',
      key,
    );
    const blocked = await db.all('SELECT at, fn, code FROM blocked WHERE key = ? ORDER BY at DESC LIMIT 20', key);
    return c.json({
      record,
      events: [...events.map((e) => ({ ...e, data: JSON.parse(e.data) })), ...late.events.filter((e) => e.key === key)],
      blocked,
      similar: await similar(db, late, record),
    });
  });

  /** How far the service has kept the passport up to date: invoices it follows, and its latest readings. */
  app.get('/api/passport', limited('read'), async (c) => {
    const { db, deployment } = make(c);
    if (typeof deployment.passport !== 'string')
      return c.json({ error: 'This network has no passport contract.' }, 404);
    const totals = await first<{ watched: number; read: number }>(
      db,
      'SELECT count(*) AS watched, coalesce(sum(status <> -1), 0) AS read FROM watch',
    );
    const latest = await db.all('SELECT key, at, tx FROM watch WHERE tx IS NOT NULL ORDER BY at DESC LIMIT 3');
    return c.json({ passport: deployment.passport, ...totals, latest });
  });

  /**
   * The payment record of one party. An account gets its record as a seller, and as a buyer both for invoices it
   * confirmed itself and for the tax numbers bound to it. A 64-character reference is a buyer's hashed tax number.
   */
  app.get('/api/passport/of/:id', limited('read'), async (c) => {
    const { db, chain, deployment } = make(c);
    if (typeof deployment.passport !== 'string')
      return c.json({ error: 'This network has no passport contract.' }, 404);
    const passport = deployment.passport;
    const id = c.req.param('id') ?? '';
    const subject = (kind: 'Buyer' | 'Seller', value: xdr.ScVal) =>
      xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(kind), value]);
    const history = (s: xdr.ScVal) => chain.read<unknown>(invoke(passport, 'history', s)).then(plain);
    const asBuyer = (ref: string) => history(subject('Buyer', xdr.ScVal.scvBytes(Buffer.from(ref, 'hex'))));
    if (KEY.test(id.toLowerCase())) {
      const ref = id.toLowerCase();
      return c.json({ seller: null, buyer: [{ ref, via: 'reference', history: await asBuyer(ref) }] });
    }
    if (!StrKey.isValidEd25519PublicKey(id) && !StrKey.isValidContract(id)) {
      return c.json({ error: 'Give an account, a contract or a 64-character reference.' }, 400);
    }
    const bound = await db.all<{ id: string }>('SELECT id FROM bindings WHERE account = ? LIMIT 5', id);
    const refs = [
      { ref: toHex(accountRef(id)), via: 'account' },
      ...bound.map((b) => ({ ref: b.id, via: 'tax number' })),
    ];
    const [seller, ...buyers] = await Promise.all([
      history(subject('Seller', address(id))),
      ...refs.map((r) => asBuyer(r.ref)),
    ]);
    return c.json({ seller, buyer: refs.map((r, i) => ({ ...r, history: buyers[i] })) });
  });

  /** What the passport has learned about the buyer and the seller, and what cover on the invoice costs. Read from the ledger. */
  app.get('/api/records/:key/standing', limited('read'), async (c) => {
    const key = (c.req.param('key') ?? '').toLowerCase();
    if (!KEY.test(key)) return c.json({ error: 'An invoice key has 64 hexadecimal characters.' }, 400);
    const { db, chain, deployment } = make(c);
    const { passport, cover } = deployment as { passport?: string; cover?: string };
    if (!passport) return c.json({ error: 'This network has no passport contract.' }, 404);
    const record = await first<{ seller: string; buyer_ref: string | null }>(
      db,
      'SELECT seller, buyer_ref FROM records WHERE key = ?',
      key,
    );
    if (!record?.buyer_ref) return c.json({ error: describeError(20).message }, 404);
    const bytes = (hex: string) => xdr.ScVal.scvBytes(Buffer.from(hex, 'hex'));
    const subject = (kind: string, value: xdr.ScVal) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(kind), value]);
    const read = (contract: string | undefined, fn: string, ...args: xdr.ScVal[]) =>
      contract
        ? chain.read<unknown>(invoke(contract, fn, ...args)).catch((e: Error) => {
            if (e instanceof NoAnswer) throw e;
            return null;
          })
        : Promise.resolve(null);
    // The number of the pool's error says why it sells no cover.
    const price = async () => {
      if (!cover) return { quote: null, refused: null };
      try {
        return { quote: await chain.read<unknown>(invoke(cover, 'quote', bytes(key))), refused: null };
      } catch (e) {
        if (e instanceof NoAnswer) throw e;
        const code = /Error\(Contract, #(\d+)\)/.exec((e as Error).message)?.[1];
        return { quote: null, refused: code ? Number(code) : null };
      }
    };
    const [buyer_named, buyer, seller, seen, held, { quote, refused }] = await Promise.all([
      read(passport, 'names_buyer', bytes(record.buyer_ref)),
      read(passport, 'history', subject('Buyer', bytes(record.buyer_ref))),
      read(passport, 'history', subject('Seller', address(record.seller))),
      read(passport, 'seen', bytes(key)),
      read(cover, 'cover', bytes(key)),
      price(),
    ]);
    const kept = await first(db, 'SELECT status, late, at, tx FROM watch WHERE key = ?', key);
    return c.json(
      plain({
        passport,
        cover: cover ?? null,
        buyer_named,
        buyer,
        seller,
        seen,
        held,
        quote,
        refused,
        kept: kept ?? null,
      }) as object,
    );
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

  // --- Refused calls ---

  app.get('/api/blocked', limited('read'), async (c) => {
    const rows = await make(c).db.all<{ at: string; fn: string; code: ErrorCode; key: string | null }>(
      'SELECT at, fn, code, key FROM blocked ORDER BY at DESC LIMIT 25',
    );
    return c.json({ blocked: rows.map((r) => ({ ...r, ...describeError(r.code) })) });
  });

  // A refused call leaves no trace on the ledger. A visitor reports the call,
  // and it is only logged if the contract refuses it here too.
  app.post('/api/blocked', limited('demo', 'refused '), async (c) => {
    const ctx = make(c);
    const { func } = parseSubmission({ ...((await c.req.json()) as object), auth: [] });
    const call = readCall(func);
    if (call?.contract !== ctx.deployment.registry) return c.json({ error: 'Not a call to the registry.' }, 400);
    const code = await ctx.chain.refusal(func);
    if (code === undefined) return c.json({ blocked: false });
    const at = new Date().toISOString();
    const nameless = call.fn === 'register' || call.fn === 'bind';
    const key = nameless ? null : invoiceOf(call);
    // Anyone can make up refused calls. So the invoice must exist, one about the same invoice and reason counts
    // once a minute, and there is an end to it each day. Calls that name no invoice cannot use up more than half of it.
    const most = nameless ? REFUSALS_PER_DAY / 2 : REFUSALS_PER_DAY;
    const id = createHash('sha256')
      .update([call.fn, code, key, at.slice(0, 16)].join())
      .digest('hex');
    await fresh(c)
      .then(({ late: { records } }) =>
        ctx.db.batch([
          [
            `INSERT OR IGNORE INTO blocked SELECT ?, ?, ?, ?, ? WHERE (? OR EXISTS (SELECT 1 FROM records WHERE key = ?))
        AND (SELECT count(*) FROM (SELECT 1 FROM blocked WHERE at >= ? LIMIT ?)) < ?`,
            id,
            at,
            call.fn,
            code,
            key,
            Number(nameless || (key !== null && records.has(key))),
            key,
            at.slice(0, 10),
            most,
            most,
          ],
        ]),
      )
      .catch((e) => console.error(e)); // The visitor still gets the reason.
    return c.json({ blocked: true, ...describeError(code) });
  });

  // --- The free check, read from the ledger ---

  app.get('/api/check/:key', limited('read'), async (c) => {
    const key = (c.req.param('key') ?? '').toLowerCase();
    if (!KEY.test(key)) return c.json({ error: 'An invoice key has 64 hexadecimal characters.' }, 400);
    const { chain, deployment } = make(c);
    const record = await chain.read<{ status: Status } | null | undefined>(
      invoke(deployment.registry, 'record', xdr.ScVal.scvBytes(Buffer.from(key, 'hex'))),
    );
    // `free` alone would say the same about a sold invoice and one that nobody has registered yet.
    const status = record ? STANDING[record.status] : 'not_registered';
    return c.json({ key, status, free: status === 'free' });
  });

  // --- The paid check ---

  app.use(
    '/v1/*',
    cors({
      origin: '*',
      allowMethods: ['GET'],
      allowHeaders: ['PAYMENT-SIGNATURE'],
      exposeHeaders: ['PAYMENT-REQUIRED', 'PAYMENT-RESPONSE'],
    }),
  );
  app.get('/v1/check/:key', limited('read'), async (c) => {
    const key = (c.req.param('key') ?? '').toLowerCase();
    // Checked first, so that nobody pays for a typing mistake.
    if (!KEY.test(key)) return c.json({ error: 'An invoice key has 64 hexadecimal characters.' }, 400);
    const ctx = make(c);
    if (!ctx.paid) return c.json({ error: 'Paid checks run on testnet only.' }, 404);
    return ctx.paid.handle(c, () => answer(ctx, key));
  });

  // --- Requests from sellers to buyers ---

  app.get('/api/ack-requests', limited('read'), async (c) => {
    const rows = await make(c).db.all<{ id: string; at: string; seller: string; claim: string }>(
      'SELECT id, at, seller, claim FROM ack_requests WHERE buyer = ? ORDER BY at DESC LIMIT 200',
      c.req.query('buyer') ?? '',
    );
    return c.json({ requests: rows.map((r) => ({ ...r, claim: JSON.parse(r.claim) })) });
  });

  app.post('/api/ack-requests', limited('demo'), async (c) => {
    const body = (await c.req.json()) as { [k: string]: unknown };
    const { buyer, seller, invoice_ref, face, currency, due } = body;
    const account = (a: unknown) =>
      typeof a === 'string' && (StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a));
    const ok =
      account(buyer) &&
      account(seller) &&
      KEY.test(String(invoice_ref)) &&
      /^[1-9]\d{0,17}$/.test(String(face)) &&
      /^[A-Z]{3}$/.test(String(currency)) &&
      Number.isSafeInteger(due) &&
      Number(due) > 0 &&
      Number(due) < YEAR_2100;
    if (!ok) return c.json({ error: 'The request is incomplete.' }, 400);
    if (await requestsOver(make(c).db, visitor(c)))
      return c.json({ error: 'Your network address has sent its share of requests for today.' }, 429);
    const claim = JSON.stringify({ seller, invoice_ref, face: String(face), currency, due });
    const id = createHash('sha256').update(`${buyer}${claim}`).digest('hex');
    await make(c).db.batch([
      [
        'INSERT OR IGNORE INTO ack_requests VALUES (?, ?, ?, ?, ?)',
        id,
        new Date().toISOString(),
        buyer as string,
        seller as string,
        claim,
      ],
    ]);
    return c.json({ id });
  });

  // --- Sponsored fees ---

  app.post('/api/relay', limited('relay'), async (c) => {
    const { relay, deployment } = make(c);
    const call = parseSubmission(await c.req.json());
    const { chain } = make(c);
    const contracts: Record<string, readonly string[]> = {};
    if (deployment.vault) contracts[deployment.vault] = VAULT_CALLS;
    if (deployment.notes) contracts[deployment.notes] = NOTES_CALLS;
    if (typeof deployment.cover === 'string') contracts[deployment.cover] = COVER_CALLS;
    for (const app of Object.values(deployment.lenders ?? {}).flat()) contracts[app] = LENDER_CALLS;
    let refused = refusedBy(
      {
        registry: deployment.registry,
        tokens: Object.values(deployment.tokens),
        accountWasm: deployment.smart_account?.wasm_hash,
        contracts,
      },
      call,
    );
    /** Anyone can deploy the code of a note, but only the factory's own notes are in its list. */
    const isNote = async (id: string) => {
      const { notes, note_wasm_hash } = deployment;
      if (!notes || !note_wasm_hash || (await codeOf(chain, id)) !== note_wasm_hash) return false;
      const invoice = await chain.read<Uint8Array>(invoke(id, 'invoice'));
      return (
        (await chain.read<string | undefined>(invoke(notes, 'note_of', xdr.ScVal.scvBytes(Buffer.from(invoice))))) ===
        id
      );
    };
    const target = readCall(call.func);
    if (refused && target && NOTE_CALLS.has(target.fn) && call.auth.length && (await isNote(target.contract)))
      refused = undefined;
    if (refused) return c.json({ success: false, error: refused }, 403);
    const result = onItsWay(await outlive(c, relay(call)));
    return c.json(result, result.success ? 200 : 422);
  });

  // --- MOCK demo helpers ---

  app.post('/api/demo/invoice', limited('demo'), async (c) => {
    const { demo } = make(c);
    if (!demo) return c.json({ error: 'Demo helpers are off.' }, 404);
    const { country, total } = (await c.req.json()) as { country?: string; total?: number };
    if (country !== 'IN' && country !== 'BR') return c.json({ error: 'country is IN or BR' }, 400);
    const amount = Math.round(Math.min(Math.max(Number(total) || 900, 1), 1_500) * 100) / 100;
    return c.json({ mock: true, ...demoInvoice(country, amount, demo.invoiceKey) });
  });

  app.post('/api/demo/bind', limited('demo'), async (c) => {
    const body = (await c.req.json()) as { identifier?: string };
    const result = await outlive(c, demoBind(make(c), parseSubmission(body), String(body.identifier)));
    return c.json({ mock: true, ...result }, result.success ? 200 : 422);
  });

  /** Creates a test account through the network's faucet. The browser may not reach it, and it fails now and then. */
  app.post('/api/demo/account', limited('demo'), async (c) => {
    const { account } = (await c.req.json()) as { account?: string };
    if (!account || !StrKey.isValidEd25519PublicKey(account)) return c.json({ error: 'That is not an account.' }, 400);
    const { friendbot } = make(c);
    for (let attempt = 1; attempt <= 3; attempt++) {
      const r = await fetch(`${friendbot}?addr=${account}`).catch(() => undefined);
      if (r?.ok || (r && /AlreadyExist/i.test(await r.text()))) return c.json({ ok: true });
      if (attempt < 3) await new Promise((done) => setTimeout(done, 300 * attempt));
    }
    return c.json({ error: 'The test network did not create the account. Try again in a minute.' }, 502);
  });

  app.post('/api/demo/fund', limited('demo'), async (c) => {
    const { account } = (await c.req.json()) as { account?: string };
    if (!account || !(StrKey.isValidContract(account) || StrKey.isValidEd25519PublicKey(account))) {
      return c.json({ error: 'That is not an account.' }, 400);
    }
    const result = await outlive(c, demoFund(make(c), account, visitor(c)));
    return c.json({ mock: true, ...result }, result.success ? 200 : 422);
  });

  app.post('/api/demo/offer', limited('demo'), async (c) => {
    const { soon, only } = (await c.req.json().catch(() => ({}))) as { soon?: unknown; only?: unknown };
    if (
      only !== undefined &&
      !(typeof only === 'string' && (StrKey.isValidEd25519PublicKey(only) || StrKey.isValidContract(only)))
    ) {
      return c.json({ error: 'That is not an account.' }, 400);
    }
    const over = await offersOver(make(c).db, visitor(c));
    if (over) return c.json({ mock: true, success: false, error: over }, 422);
    const result = await demoOffer(make(c), { soon: soon === true, only: only as string | undefined });
    return c.json({ mock: true, ...result }, result.success ? 200 : 422);
  });

  app.all('/api/*', (c) => c.json({ error: 'There is nothing at this address.' }, 404));
  return app;
}

/** Contract values as JSON: big numbers as decimal text and bytes as hex. */
function plain(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Uint8Array) return Buffer.from(value).toString('hex');
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  return value;
}
