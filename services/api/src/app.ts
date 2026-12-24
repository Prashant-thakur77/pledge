import { StrKey, xdr } from '@stellar/stellar-sdk';
import { type ErrorCode, ERRORS, Level, Status, accountRef, toHex } from '@pledge/sdk';
import { createHash } from 'node:crypto';
import { type Context as HttpContext, Hono } from 'hono';
import { cors } from 'hono/cors';
import { NoAnswer, address, codeOf, describeError, invoiceOf, invoke, readCall } from './chain.ts';
import type { Context } from './context.ts';
import { type Db, type Value, first } from './db.ts';
import { GIFT, GIFTS_PER_DAY, demoBind, demoFund, demoInvoice, demoOffer } from './demo.ts';
import type { Event } from './fold.ts';
import { type DetailedRow, type Late, readLate, sync } from './indexer.ts';
import { answer } from './paid.ts';
import { COVER_CALLS, NOTE_CALLS, NOTES_CALLS, VAULT_CALLS, parseSubmission, refusedBy } from './relay.ts';

/** How old the index may be before a reader waits for an update. */
const FRESH_MS = 4_000;
/** How long a reader waits for that update. It goes on without them. */
const PATIENCE_MS = 2_500;
const KEY = /^[0-9a-f]{64}$/;
const OPEN = [Status.Pledged, Status.PartiallyPaid, Status.Disputed];

/** The day of an invoice in India. Brazilian keys only tell the month, which is read as its first day. */
const dayOf = (r: DetailedRow) => (r.issued ? Math.floor((r.issued + 19_800) / 86_400) : undefined);

/**
 * Other invoices that could stand for the same sale. The contract accepts them,
 * because honest sellers have such pairs too, so this is only a hint.
 */
async function similar(db: Db, late: Late, r: DetailedRow) {
  const rows = await db.all<DetailedRow>(
    'SELECT * FROM records WHERE seller = ? AND face = ? AND currency = ? AND key <> ? LIMIT 50', r.seller, r.face, r.currency, r.key);
  const all = new Map([...rows, ...late.records.values()].map((o) => [o.key, late.records.get(o.key) ?? o]));
  return [...all.values()]
    .filter((o) => o.key !== r.key && o.seller === r.seller && o.face === r.face && o.currency === r.currency)
    .flatMap((o) => {
      const sameDay = o.buyer_ref !== null && o.buyer_ref === r.buyer_ref && dayOf(o) !== undefined && dayOf(o) === dayOf(r);
      const why = sameDay ? 'same_buyer_and_day' as const : o.level !== r.level ? 'other_proof' as const : undefined;
      return why ? [{ key: o.key, status: o.status, level: o.level, why }] : [];
    }).slice(0, 5);
}

type Make = (c: HttpContext) => Context;

/** Lets work finish after the answer is sent. Only Workers have to be asked. */
function afterwards(c: HttpContext, work: Promise<unknown>) {
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    // Node finishes it anyway.
  }
}

export function createApp(make: Make) {
  const app = new Hono();
  const visitor = (c: HttpContext) => c.req.header('cf-connecting-ip') ?? 'local';
  const limited = (kind: 'relay' | 'demo' | 'read') => async (c: HttpContext, next: () => Promise<void>) => {
    if (!(await make(c).allow(kind, visitor(c)))) return c.json({ error: 'Too many requests. Wait a minute.' }, 429);
    await next();
  };

  app.onError((e, c) => {
    if (e instanceof NoAnswer) {
      console.error(e);
      return c.json({ error: 'The Stellar network did not answer, so this is not known. Try again in a minute.' }, 503);
    }
    if (e instanceof TypeError || e instanceof SyntaxError || e.name === 'XdrError') return c.json({ error: e.message }, 400);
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
  const remember = (c: HttpContext, url: string, changed: string, body: unknown) => {
    if (answers.size > 500) answers.clear();
    answers.set(url, { changed, body });
    const { kept } = make(c);
    if (kept) afterwards(c, kept.put(url, body).catch((e) => console.error(e)));
    return body;
  };
  /** If the database fails, the last answer kept at the edge is better than an error. */
  const orKept = (key: (c: HttpContext) => string, handler: (c: HttpContext) => Promise<Response>) => async (c: HttpContext) => {
    try {
      return await handler(c);
    } catch (e) {
      const old = await make(c).kept?.get(key(c)).catch(() => undefined);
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
    if (Date.now() - Number(last?.v ?? 0) > FRESH_MS) {
      // Old data is better than none when the RPC is down.
      const { db, rpc, deployment: { registry, ledger } } = ctx;
      const update = sync(db, rpc, registry, ledger).then(() => { late = undefined; }, async (e) => {
        console.error(e);
        if (late && Date.now() - late.at < FRESH_MS) return;
        late = { value: await readLate(db, rpc, registry), at: Date.now() };
      }).catch((e) => console.error(e));
      afterwards(c, update);
      // Public totals may be a few seconds old; a visitor's own list waits for what they just did.
      if (wait) await Promise.race([update, new Promise((done) => setTimeout(done, PATIENCE_MS))]);
    }
    const pending = late?.value;
    const changed = pending && (pending.events.length || pending.records.size) ? undefined
      : (await first<{ v: string }>(ctx.db, "SELECT v FROM meta WHERE k = 'changed'"))?.v ?? '0';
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
    const read = (contract: string | undefined, fn: string, ...args: xdr.ScVal[]) => contract
      ? chain.read<bigint>(invoke(contract, fn, ...args)).catch(() => null)
      : Promise.resolve(null);
    const today = new Date().toISOString().slice(0, 10);
    const [treasury, coverAssets, coverReserved, vaultAssets, gifts, meta] = await Promise.all([
      demo ? read(deployment.tokens.USDC, 'balance', address(demo.treasury.publicKey())) : Promise.resolve(null),
      read(cover, 'total_assets'),
      read(cover, 'reserved'),
      read(vault, 'total_assets'),
      first<{ n: number }>(db, 'SELECT count(*) AS n FROM faucet WHERE at > ?', today).catch(() => undefined),
      first<{ v: string }>(db, "SELECT v FROM meta WHERE k = 'synced_at'").catch(() => undefined),
    ]);
    return c.json(plain({
      treasury_usdc: treasury, gift_usdc: demo ? GIFT : null,
      gifts_today: gifts?.n ?? null, gifts_per_day: GIFTS_PER_DAY,
      cover_assets: coverAssets, cover_reserved: coverReserved, vault_assets: vaultAssets,
      synced_at: meta ? Number(meta.v) : null,
    }) as object);
  });

  app.get('/api/stats', limited('read'), orKept(() => 'stats', async (c) => {
    const { db, deployment, changed } = await fresh(c, false);
    if (changed !== undefined) {
      const kept = answers.get('stats');
      if (kept?.changed === changed) return c.json(kept.body as object);
      const stored = await first<{ v: string }>(db, "SELECT v FROM meta WHERE k = 'stats'");
      const saved = stored && (JSON.parse(stored.v) as { changed: string; body: object });
      if (saved?.changed === changed) return c.json(remember(c, 'stats', changed, saved.body) as object);
    }
    const groups = await db.all<{ level: number; status: number; test_key: number; n: number }>(
      'SELECT level, status, test_key, count(*) AS n FROM records GROUP BY level, status, test_key');
    const money = await db.all<{ token: string; advance: string; paid: string }>(
      'SELECT token, advance, paid FROM records WHERE owner IS NOT NULL');
    const blocked = await db.all<{ code: ErrorCode; n: number }>('SELECT code, count(*) AS n FROM blocked GROUP BY code ORDER BY n DESC');
    const { sellers } = (await first<{ sellers: number }>(db, 'SELECT count(DISTINCT seller) AS sellers FROM records'))!;
    const ours = JSON.stringify(deployment.load_test_sellers ?? []);
    const load = (await first<{ n: number }>(db, 'SELECT count(*) AS n FROM records WHERE seller IN (SELECT value FROM json_each(?))', ours))!;
    const genuine = await db.all<{ key: string }>('SELECT key FROM records WHERE level = ? AND test_key = 0 ORDER BY registered_at LIMIT 3', Level.GovSigned);
    const sum = (rows: { n: number }[]) => rows.reduce((n, g) => n + g.n, 0);
    const tally = (field: 'level' | 'status', names: object) => Object.fromEntries(
      Object.entries(names).filter(([, v]) => typeof v === 'number')
        .map(([name, v]) => [name, sum(groups.filter((g) => g[field] === v))]));
    const total = (field: 'advance' | 'paid') => {
      const by: { [token: string]: string } = {};
      for (const m of money) by[m.token] = String(BigInt(by[m.token] ?? 0) + BigInt(m[field]));
      return by;
    };
    const body = {
      invoices: sum(groups), sellers, financed: money.length,
      by_level: tally('level', Level), by_status: tally('status', Status),
      from_load_tests: load.n, signed_by_a_government: genuine.map((r) => r.key),
      signed_by_test_key: sum(groups.filter((g) => g.test_key)),
      advanced: total('advance'), repaid: total('paid'),
      blocked: blocked.map((b) => ({ ...describeError(b.code), n: b.n })),
    };
    if (changed !== undefined) {
      remember(c, 'stats', changed, body);
      await db.batch([["INSERT INTO meta VALUES ('stats', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", JSON.stringify({ changed, body })]]);
    }
    return c.json(body);
  }));

  app.get('/api/records', limited('read'), orKept((c) => new URL(c.req.url).search, async (c) => {
    const personal = ['seller', 'owner', 'buyer', 'offered'].some((k) => c.req.query(k));
    const { db, late, deployment, changed } = await fresh(c, personal);
    const url = new URL(c.req.url);
    const kept = answers.get(url.search);
    if (changed !== undefined && kept?.changed === changed) return c.json(kept.body as object);
    const q = c.req.query();
    const limit = Math.min(Math.max(Math.trunc(Number(q.limit)) || 25, 1), 100);
    const where: string[] = [];
    const args: Value[] = [];
    const match = (sql: string, ...values: Value[]) => { where.push(sql); args.push(...values); };
    if (q.seller) match('seller = ?', q.seller);
    if (q.owner) match('owner = ?', q.owner);
    if (q.status) match('status IN (SELECT value FROM json_each(?))', JSON.stringify(q.status.split(',').map(Number)));
    if (q.offered) match('offered = 1');
    const tests = q.visitors ? deployment.load_test_sellers ?? [] : [];
    if (tests.length) match('seller NOT IN (SELECT value FROM json_each(?))', JSON.stringify(tests));
    if (q.before) match('registered_at < ?', q.before);
    // A buyer is named by a tax identifier linked to the account, or by the account itself.
    const buyers = q.buyer ? [q.buyer_ref, ...(await db.all<{ id: string }>('SELECT id FROM bindings WHERE account = ?', q.buyer)).map((b) => b.id),
      ...late.events.filter((e) => e.type === 'bound' && e.data.account === q.buyer).map((e) => e.data.id as string)] : undefined;
    if (buyers) match('buyer_ref IN (SELECT value FROM json_each(?))', JSON.stringify(buyers));
    const rows = await db.all<DetailedRow>(
      `SELECT * FROM records ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY registered_at DESC LIMIT ?`,
      ...args, limit);
    const wanted = (r: DetailedRow) => (!q.seller || r.seller === q.seller) && (!q.owner || r.owner === q.owner)
      && (!q.status || q.status.split(',').map(Number).includes(r.status)) && (!q.offered || r.offered === 1)
      && !tests.includes(r.seller) && (!q.before || r.registered_at < q.before) && (!buyers || buyers.includes(r.buyer_ref ?? undefined));
    const records = [...[...late.records.values()].filter(wanted), ...rows.filter((r) => !late.records.has(r.key))]
      .sort((a, b) => (a.registered_at < b.registered_at ? 1 : -1)).slice(0, limit);
    if (changed !== undefined) remember(c, url.search, changed, { records });
    return c.json({ records });
  }));

  app.get('/api/records/:key', limited('read'), async (c) => {
    const key = (c.req.param('key') ?? '').toLowerCase();
    if (!KEY.test(key)) return c.json({ error: 'An invoice key has 64 hexadecimal characters.' }, 400);
    const { db, late, chain, deployment } = await fresh(c);
    const record = late.records.get(key) ?? await first<DetailedRow>(db, 'SELECT * FROM records WHERE key = ?', key);
    if (!record) {
      // The index can trail the ledger by a few seconds. Ask the contract before saying no.
      const onChain = await chain.read<unknown>(invoke(deployment.registry, 'record', xdr.ScVal.scvBytes(Buffer.from(key, 'hex'))));
      return onChain ? c.json({ pending: true }, 202) : c.json({ error: describeError(20).message }, 404);
    }
    const events = await db.all<Omit<Event, 'data'> & { data: string }>('SELECT * FROM events WHERE key = ? ORDER BY id', key);
    const blocked = await db.all('SELECT at, fn, code FROM blocked WHERE key = ? ORDER BY at DESC LIMIT 20', key);
    return c.json({ record, events: [...events.map((e) => ({ ...e, data: JSON.parse(e.data) })), ...late.events.filter((e) => e.key === key)], blocked, similar: await similar(db, late, record) });
  });

  /** How far the service has kept the passport up to date: invoices it follows, and its latest readings. */
  app.get('/api/passport', limited('read'), async (c) => {
    const { db, deployment } = make(c);
    if (typeof deployment.passport !== 'string') return c.json({ error: 'This network has no passport contract.' }, 404);
    const totals = await first<{ watched: number; read: number }>(db, 'SELECT count(*) AS watched, coalesce(sum(status <> -1), 0) AS read FROM watch');
    const latest = await db.all('SELECT key, at, tx FROM watch WHERE tx IS NOT NULL ORDER BY at DESC LIMIT 3');
    return c.json({ passport: deployment.passport, ...totals, latest });
  });

  /**
   * The payment record of one party. An account gets its record as a seller, and as a buyer both for invoices it
   * confirmed itself and for the tax numbers bound to it. A 64-character reference is a buyer's hashed tax number.
   */
  app.get('/api/passport/of/:id', limited('read'), async (c) => {
    const { db, chain, deployment } = make(c);
    if (typeof deployment.passport !== 'string') return c.json({ error: 'This network has no passport contract.' }, 404);
    const passport = deployment.passport;
    const id = c.req.param('id') ?? '';
    const subject = (kind: 'Buyer' | 'Seller', value: xdr.ScVal) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(kind), value]);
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
    const refs = [{ ref: toHex(accountRef(id)), via: 'account' }, ...bound.map((b) => ({ ref: b.id, via: 'tax number' }))];
    const [seller, ...buyers] = await Promise.all([history(subject('Seller', address(id))), ...refs.map((r) => asBuyer(r.ref))]);
    return c.json({ seller, buyer: refs.map((r, i) => ({ ...r, history: buyers[i] })) });
  });

  /** What the passport has learned about the buyer and the seller, and what cover on the invoice costs. Read from the ledger. */
  app.get('/api/records/:key/standing', limited('read'), async (c) => {
    const key = (c.req.param('key') ?? '').toLowerCase();
    if (!KEY.test(key)) return c.json({ error: 'An invoice key has 64 hexadecimal characters.' }, 400);
    const { db, chain, deployment } = make(c);
    const { passport, cover } = deployment as { passport?: string; cover?: string };
    if (!passport) return c.json({ error: 'This network has no passport contract.' }, 404);
    const record = await first<{ seller: string; buyer_ref: string | null }>(db, 'SELECT seller, buyer_ref FROM records WHERE key = ?', key);
    if (!record?.buyer_ref) return c.json({ error: describeError(20).message }, 404);
    const bytes = (hex: string) => xdr.ScVal.scvBytes(Buffer.from(hex, 'hex'));
    const subject = (kind: string, value: xdr.ScVal) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(kind), value]);
    const read = (contract: string | undefined, fn: string, ...args: xdr.ScVal[]) => contract
      ? chain.read<unknown>(invoke(contract, fn, ...args)).catch((e: Error) => { if (e instanceof NoAnswer) throw e; return null; })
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
    return c.json(plain({ passport, cover: cover ?? null, buyer_named, buyer, seller, seen, held, quote, refused, kept: kept ?? null }) as object);
  });

  app.get('/api/seller/:account/exposure', limited('read'), async (c) => {
    const { db, late } = await fresh(c);
    const seller = c.req.param('account') ?? '';
    const rows = [
      ...(await db.all<{ key: string; currency: string; face: string }>(
        `SELECT key, currency, face FROM records WHERE seller = ? AND level <= ? AND status IN (${OPEN.join()}) AND owner IS NOT NULL`,
        seller, Level.IssuerSigned)).filter((r) => !late.records.has(r.key)),
      ...[...late.records.values()].filter((r) => r.seller === seller && r.level <= Level.IssuerSigned && OPEN.includes(r.status) && r.owner),
    ];
    const exposure: { [currency: string]: string } = {};
    for (const r of rows) exposure[r.currency] = String(BigInt(exposure[r.currency] ?? 0) + BigInt(r.face));
    return c.json({ seller, exposure });
  });

  // --- Refused calls ---

  app.get('/api/blocked', limited('read'), async (c) => {
    const rows = await make(c).db.all<{ at: string; fn: string; code: ErrorCode; key: string | null }>(
      'SELECT at, fn, code, key FROM blocked ORDER BY at DESC LIMIT 25');
    return c.json({ blocked: rows.map((r) => ({ ...r, ...describeError(r.code) })) });
  });

  // A refused call leaves no trace on the ledger. A visitor reports the call,
  // and it is only logged if the contract refuses it here too.
  app.post('/api/blocked', limited('read'), async (c) => {
    const ctx = make(c);
    const { func } = parseSubmission({ ...((await c.req.json()) as object), auth: [] });
    const call = readCall(func);
    if (call?.contract !== ctx.deployment.registry) return c.json({ error: 'Not a call to the registry.' }, 400);
    const code = await ctx.chain.refusal(func);
    if (code === undefined) return c.json({ blocked: false });
    const at = new Date().toISOString();
    const id = createHash('sha256').update(`${func.toXdr('base64')}${at.slice(0, 16)}`).digest('hex');
    const key = call.fn === 'register' || call.fn === 'bind' ? null : invoiceOf(call);
    await ctx.db.batch([['INSERT OR IGNORE INTO blocked VALUES (?, ?, ?, ?, ?)', id, at, call.fn, code, key]])
      .catch((e) => console.error(e)); // The visitor still gets the reason.
    return c.json({ blocked: true, ...describeError(code) });
  });

  // --- The free check, read from the ledger ---

  app.get('/api/check/:key', limited('read'), async (c) => {
    const key = (c.req.param('key') ?? '').toLowerCase();
    if (!KEY.test(key)) return c.json({ error: 'An invoice key has 64 hexadecimal characters.' }, 400);
    const { chain, deployment } = make(c);
    const free = await chain.read<boolean>(invoke(deployment.registry, 'is_free', xdr.ScVal.scvBytes(Buffer.from(key, 'hex'))));
    return c.json({ key, free });
  });

  // --- The paid check ---

  app.use('/v1/*', cors({
    origin: '*', allowMethods: ['GET'], allowHeaders: ['PAYMENT-SIGNATURE'], exposeHeaders: ['PAYMENT-REQUIRED', 'PAYMENT-RESPONSE'],
  }));
  app.get('/v1/check/:key', async (c) => {
    const key = c.req.param('key').toLowerCase();
    // Checked first, so that nobody pays for a typing mistake.
    if (!KEY.test(key)) return c.json({ error: 'An invoice key has 64 hexadecimal characters.' }, 400);
    const ctx = make(c);
    if (!ctx.paid) return c.json({ error: 'Paid checks run on testnet only.' }, 404);
    return ctx.paid.handle(c, () => answer(ctx, key));
  });

  // --- Requests from sellers to buyers ---

  app.get('/api/ack-requests', limited('read'), async (c) => {
    const rows = await make(c).db.all<{ id: string; at: string; seller: string; claim: string }>(
      'SELECT id, at, seller, claim FROM ack_requests WHERE buyer = ? ORDER BY at DESC LIMIT 50', c.req.query('buyer') ?? '');
    return c.json({ requests: rows.map((r) => ({ ...r, claim: JSON.parse(r.claim) })) });
  });

  app.post('/api/ack-requests', limited('demo'), async (c) => {
    const body = (await c.req.json()) as { [k: string]: unknown };
    const { buyer, seller, invoice_ref, face, currency, due } = body;
    const account = (a: unknown) => typeof a === 'string' && (StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a));
    const ok = account(buyer) && account(seller) && KEY.test(String(invoice_ref)) && /^[1-9]\d{0,17}$/.test(String(face))
      && /^[A-Z]{3}$/.test(String(currency)) && Number.isSafeInteger(due);
    if (!ok) return c.json({ error: 'The request is incomplete.' }, 400);
    const claim = JSON.stringify({ seller, invoice_ref, face: String(face), currency, due });
    const id = createHash('sha256').update(`${buyer}${claim}`).digest('hex');
    await make(c).db.batch([['INSERT OR IGNORE INTO ack_requests VALUES (?, ?, ?, ?, ?)',
      id, new Date().toISOString(), buyer as string, seller as string, claim]]);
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
    let refused = refusedBy({
      registry: deployment.registry,
      tokens: Object.values(deployment.tokens),
      accountWasm: deployment.smart_account?.wasm_hash,
      contracts,
    }, call);
    const target = readCall(call.func);
    if (refused && target && NOTE_CALLS.has(target.fn) && deployment.note_wasm_hash
      && await codeOf(chain, target.contract) === deployment.note_wasm_hash) refused = undefined;
    if (refused) return c.json({ success: false, error: refused }, 403);
    const result = await relay(call);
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
    const result = await demoBind(make(c), parseSubmission(body), String(body.identifier));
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
    const result = await demoFund(make(c), account);
    return c.json({ mock: true, ...result }, result.success ? 200 : 422);
  });

  app.post('/api/demo/offer', limited('demo'), async (c) => {
    const { soon } = (await c.req.json().catch(() => ({}))) as { soon?: unknown };
    const result = await demoOffer(make(c), soon === true);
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
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  return value;
}
