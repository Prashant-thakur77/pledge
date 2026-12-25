// What the routes share: the limits, the index brought up to date, and the answers kept from last time.
import { xdr } from '@stellar/stellar-sdk';
import type { Context as HttpContext } from 'hono';
import { describeError, invoke } from './chain.ts';
import type { Context } from './context.ts';
import { first } from './db.ts';
import { afterwards, network } from './http.ts';
import { type DetailedRow, type Late, markLoadTests, readLate, sync } from './indexer.ts';

/** How old the index may be before a reader waits for an update. */
const FRESH_MS = 4_000;
/** How long a reader waits for that update. It goes on without them. */
const PATIENCE_MS = 2_500;

export type Make = (c: HttpContext) => Context;
export type Service = ReturnType<typeof service>;
/** The context of a request, with the index as new as it could be made. `late` holds what the database could not store. */
export type Fresh = Context & { late: Late; changed: string | undefined };

export function service(make: Make) {
  const visitor = (c: HttpContext) => network(c.req.header('cf-connecting-ip') ?? 'local');
  /** With `apart`, the calls are counted by themselves, so they do not use up what the visitor needs for others. */
  const limited =
    (kind: 'relay' | 'demo' | 'read', apart = '') =>
    async (c: HttpContext, next: () => Promise<void>) => {
      if (!(await make(c).allow(kind, apart + visitor(c))))
        return c.json({ error: 'Too many requests. Wait a minute.' }, 429);
      await next();
    };

  let late: { value: Late; at: number } | undefined;
  /** Brings the index up to date, unless someone just did. */
  async function fresh(c: HttpContext, wait = true): Promise<Fresh> {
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

  /**
   * Answers built from the invoice table, kept until the indexer stores new events. The free database allows a few
   * million rows read a day, and every open desk asks again every few seconds.
   */
  const answers = new Map<string, { changed: string; body: unknown }>();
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
  /** The answer remembered for a list, if nothing has changed since. */
  const remembered = (url: string, changed: string | undefined): unknown => {
    const kept = answers.get(url);
    return changed !== undefined && kept?.changed === changed ? kept.body : undefined;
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

  /** One invoice of the index. */
  const rowOf = async ({ db, late: { records } }: Fresh, key: string) =>
    records.get(key) ?? (await first<DetailedRow>(db, 'SELECT * FROM records WHERE key = ?', key));
  /** The answer about an invoice that the index does not have. It can trail the ledger by a few seconds, so the contract is asked before saying no. */
  const notYet = async (c: HttpContext, { chain, deployment }: Fresh, key: string) =>
    (await chain.read<unknown>(invoke(deployment.registry, 'record', xdr.ScVal.scvBytes(Buffer.from(key, 'hex')))))
      ? c.json({ pending: true }, 202)
      : c.json({ error: describeError(20).message }, 404);

  return { make, visitor, limited, fresh, remember, remembered, orKept, rowOf, notYet };
}
