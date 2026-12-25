// MOCK: plays the buyers of the public demo. The vault and the cover pool each
// value a limited number of open entries, and no visitor comes back in 60 days
// to pay the invoice they made up. So the demo's treasury pays the oldest of
// them, which leaves room for the next visitor and brings the pools' money back.
import type { Keypair } from '@stellar/stellar-sdk';
import { xdr } from '@stellar/stellar-sdk';
import { Status } from '@pledge/sdk';
import { type Chain, address, i128, invoke } from './chain.ts';
import type { Db } from './db.ts';
import type { Relay } from './relay.ts';

/** This many of the newest entries stay open in each pool. The contracts take small ones up to 32. */
export const STAY_OPEN = 8;
/** A visitor may still be busy with an invoice younger than this. */
const BUSY = 2 * 3_600;
/** An invoice that a pool paid a claim on stays unpaid at least this long, so the loss can be seen. */
const LOSS_SHOWS = 86_400;
/** The demo's own invoices are worth about 10 USDC. Whoever makes a larger one has to pay it. */
const MOST = 50_0000000n;
const OPEN = `${Status.Pledged}, ${Status.PartiallyPaid}`;

const leftOn = (r: Pick<Row, 'owed' | 'paid'>) => BigInt(r.owed) - BigInt(r.paid);

interface Contracts {
  registry: string;
  tokens: { USDC: string };
  vault?: string;
  cover?: string;
}
interface Row {
  key: string;
  owed: string;
  paid: string;
}
export interface Repaid {
  paid: string[];
  failed: { key: string; error: string }[];
}

export async function payOldest(
  db: Db,
  chain: Pick<Chain, 'read' | 'signed'>,
  relay: Relay,
  treasury: Keypair,
  { registry, tokens, vault, cover }: Contracts,
  { now = Math.floor(Date.now() / 1000), limit = 3 }: { now?: number; limit?: number } = {},
): Promise<Repaid> {
  const done: Repaid = { paid: [], failed: [] };
  const TEST = `test_key = 1 AND token = ? AND status IN (${OPEN})`;
  /** Entries of a pool beyond the newest few, oldest first. */
  const crowding = async (pool: string, list: string) => {
    const keys = (await chain.read<{ key: Uint8Array }[]>(invoke(pool, list))).map((e) =>
      Buffer.from(e.key).toString('hex'),
    );
    if (keys.length <= STAY_OPEN) return [];
    const rows = await db.all<Row & { registered_at: string }>(
      `SELECT key, owed, paid, registered_at FROM records WHERE key IN (SELECT value FROM json_each(?)) AND ${TEST} ORDER BY registered_at DESC`,
      JSON.stringify(keys),
      tokens.USDC,
    );
    const before = new Date((now - BUSY) * 1000).toISOString();
    // Those that nobody pays are left out here, or a few of them would take every turn below for good.
    return rows
      .slice(STAY_OPEN)
      .filter((r) => r.registered_at < before && leftOn(r) <= MOST)
      .reverse();
  };
  const jobs: [pool: string, close: string, rows: Row[]][] = [];
  if (vault) jobs.push([vault, 'settle', await crowding(vault, 'positions')]);
  if (cover) {
    jobs.push([cover, 'end', await crowding(cover, 'promises')]);
    jobs.push([
      cover,
      'end',
      await db.all<Row>(
        `SELECT key, owed, paid FROM records WHERE owner = ? AND ${TEST} AND due < ?
           AND CAST(owed AS INTEGER) - CAST(paid AS INTEGER) <= ? ORDER BY due LIMIT ?`,
        cover,
        tokens.USDC,
        now - LOSS_SHOWS,
        Number(MOST),
        limit,
      ),
    ]);
  }
  const seen = new Set<string>();
  // Taken in turn, so that one crowded pool does not keep the other waiting.
  const turns = Array.from({ length: limit }, (_, i) =>
    jobs.flatMap(([pool, close, rows]) => (rows[i] ? [{ pool, close, row: rows[i] }] : [])),
  ).flat();
  for (const { pool, close, row } of turns) {
    if (seen.has(row.key) || seen.size >= limit) continue;
    seen.add(row.key);
    const key = xdr.ScVal.scvBytes(Buffer.from(row.key, 'hex'));
    const pay = invoke(registry, 'pay', address(treasury.publicKey()), key, i128(leftOn(row)), address(tokens.USDC));
    const result = await chain
      .signed(pay, treasury)
      .then(relay, (e: Error) => ({ success: false as const, error: e.message.split('\n')[0]! }));
    if (!result.success) {
      done.failed.push({ key: row.key, error: result.error });
      continue;
    }
    done.paid.push(row.key);
    // The pool notices the payment only when told. If this fails, the hourly clean-up tells it.
    const told = await relay({ func: invoke(pool, close, key), auth: [] });
    if (!told.success) done.failed.push({ key: row.key, error: told.error });
  }
  return done;
}
