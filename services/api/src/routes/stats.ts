// What the service is, what it has left to give, and the public totals.
import type { xdr } from '@stellar/stellar-sdk';
import { type ErrorCode, Level, Status } from '@pledge/sdk';
import type { Hono } from 'hono';
import { address, describeError, invoke } from '../chain.ts';
import { first } from '../db.ts';
import { GIFT, GIFTS_PER_DAY } from '../demo.ts';
import { plain } from '../http.ts';
import type { Service } from '../service.ts';

/** The public totals read the whole table, so they are counted again this often at most. */
const COUNT_MS = 120_000;
/** The index is stored again every five minutes, also without visitors. After three missed times something is wrong. */
const STALE_MS = 15 * 60_000;

export function stats(app: Hono, { make, limited, fresh, remember, orKept }: Service) {
  app.get('/api/config', (c) => {
    const { deployment, rpcUrl, friendbot, demo } = make(c);
    return c.json({ ...deployment, rpc_url: rpcUrl, friendbot, demo: demo !== undefined });
  });

  app.get('/api/health', limited('read'), async (c) => {
    const rows = await make(c).db.all<{ k: string; v: string }>(
      "SELECT k, v FROM meta WHERE k IN ('cursor', 'synced_at', 'gap')",
    );
    const { gap, ...meta } = Object.fromEntries(rows.map((m) => [m.k, m.v]));
    const ok = Date.now() - Number(meta.synced_at ?? 0) < STALE_MS;
    return c.json({ ok, ...meta, ...(gap && { gap: JSON.parse(gap) }) });
  });

  // What the live demo has left to give: the test-USDC treasury, the capital of the cover pool and the vault.
  app.get('/api/status', limited('read'), async (c) => {
    const { db, chain, deployment, demo } = make(c);
    const { cover, vault } = deployment;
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

  type Counted = { changed: string; at: number; body: object };
  let counted: Counted | undefined;
  app.get(
    '/api/stats',
    limited('read'),
    orKept(
      () => 'stats',
      async (c) => {
        const { db, changed } = await fresh(c, false);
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
}
