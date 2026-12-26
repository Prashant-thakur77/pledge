// The cover pool and the vault each value a limited number of open entries, so
// one that is over should leave the list. They also count what buyers still owe
// them on invoices they paid for or gave up on, and learn of a payment only when
// someone tells them. Anyone may do both; the service does it once an hour.
import type { xdr } from '@stellar/stellar-sdk';
import { Status } from '@pledge/sdk';
import { type Chain, bytes, invoke } from './chain.ts';
import { type Db, first } from './db.ts';
import type { Relay } from './relay.ts';

const DAY = 86_400;
/** The vault lets a position be written off this long after its due date. */
const GRACE = 30 * DAY;
/** The state of a cover the pool has paid out. */
const CLAIMED = 1;
/** Ledger time can trail the clock. */
const MARGIN = 300;
const CLOSED = new Set<number>([Status.Paid, Status.Released, Status.Cancelled]);
/** Each check costs one call to the network, and a Worker has a limited number: the newest invoices, and older ones in turn. */
const NEWEST = 4;
const IN_TURN = 4;

type Entry = { key: Uint8Array; due: bigint };
export interface Tidied {
  ended: string[];
  settled: string[];
  failed: { key: string; error: string }[];
}

export async function tidy(
  db: Db,
  chain: Pick<Chain, 'read'>,
  relay: Relay,
  contracts: { cover?: string; vault?: string },
  { now = Math.floor(Date.now() / 1000), limit = 3 }: { now?: number; limit?: number } = {},
): Promise<Tidied> {
  const done: Tidied = { ended: [], settled: [], failed: [] };
  // Counted, not read from the clock: in some hours another job takes the run.
  const run = Number(
    (await first<{ v: string }>(
      db,
      "INSERT INTO meta VALUES ('tidy_run', '1') ON CONFLICT (k) DO UPDATE SET v = v + 1 RETURNING v",
    ))!.v,
  );
  /** The part of a list that this run looks at. The next runs take the rest. */
  const inTurn = <T>(all: T[]) => {
    const from = (run % Math.max(Math.ceil(all.length / IN_TURN), 1)) * IN_TURN;
    return all.slice(from, from + IN_TURN);
  };
  /** Invoices of `owner` on which the contract still counts another debt than the register shows. */
  const paidSince = async (owner: string, counted: (key: xdr.ScVal) => Promise<bigint | undefined>) => {
    const all = await db.all<{ key: string; status: number; owed: string; paid: string }>(
      `SELECT key, status, owed, paid FROM records WHERE owner = ? AND status IN (${[Status.PartiallyPaid, ...CLOSED].join()})
       ORDER BY last_event DESC LIMIT 1000`,
      owner,
    );
    const rows = [...all.slice(0, NEWEST), ...inTurn(all.slice(NEWEST))];
    const debts = await Promise.all(rows.map((r) => counted(bytes(r.key))));
    return rows
      .filter(
        (r, i) => debts[i] !== undefined && debts[i] !== (CLOSED.has(r.status) ? 0n : BigInt(r.owed) - BigInt(r.paid)),
      )
      .map((r) => r.key)
      .slice(0, limit);
  };
  const over = async (entries: Entry[], after: number) => {
    const keys = entries.map((e) => Buffer.from(e.key).toString('hex'));
    if (!keys.length) return [];
    const status = new Map(
      (
        await db.all<{ key: string; status: number }>(
          'SELECT key, status FROM records WHERE key IN (SELECT value FROM json_each(?))',
          JSON.stringify(keys),
        )
      ).map((r) => [r.key, r.status]),
    );
    const late = (e: Entry) => Number(e.due) + after < now - MARGIN;
    return keys
      .filter((k, i) => CLOSED.has(status.get(k)!) || (status.get(k) !== Status.Disputed && late(entries[i]!)))
      .slice(0, limit);
  };
  const ask = async (contract: string, fn: string, keys: string[], into: string[]) => {
    for (const key of keys) {
      const result = await relay({ func: invoke(contract, fn, bytes(key)), auth: [] });
      if (result.success) into.push(key);
      else done.failed.push({ key, error: result.error });
    }
  };
  const { cover, vault } = contracts;
  /** Covers of a holder who has handed the invoice over since. The contract keeps their place until someone ends them. */
  const handedOver = async (contract: string, entries: Entry[]) => {
    const moved = inTurn(
      await db.all<{ key: string; owner: string }>(
        `SELECT key, owner FROM records WHERE key IN (SELECT value FROM json_each(?)) AND status NOT IN (${[...CLOSED].join()})
         AND EXISTS (SELECT 1 FROM events WHERE events.key = records.key AND type = 'transferred') ORDER BY key`,
        JSON.stringify(entries.map((e) => Buffer.from(e.key).toString('hex'))),
      ),
    );
    const covers = await Promise.all(
      moved.map((r) => chain.read<{ holder: string } | undefined>(invoke(contract, 'cover', bytes(r.key)))),
    );
    return moved.filter((r, i) => covers[i] && covers[i].holder !== r.owner).map((r) => r.key);
  };
  if (cover) {
    const [open, rules] = await Promise.all([
      chain.read<Entry[]>(invoke(cover, 'promises')),
      chain.read<{ wait: bigint; claim_window: bigint }>(invoke(cover, 'rules')),
    ]);
    const ending = await over(open, Number(rules.wait + rules.claim_window));
    ending.push(...(await handedOver(cover, open)).filter((key) => !ending.includes(key)));
    await ask(cover, 'end', ending.slice(0, limit), done.ended);
    await ask(
      cover,
      'end',
      await paidSince(cover, async (key) => {
        const c = await chain.read<{ state: number; owing: bigint } | undefined>(invoke(cover, 'cover', key));
        return c?.state === CLAIMED ? c.owing : undefined;
      }),
      done.ended,
    );
  }
  if (vault) {
    await ask(vault, 'settle', await over(await chain.read<Entry[]>(invoke(vault, 'positions')), GRACE), done.settled);
    await ask(
      vault,
      'settle',
      await paidSince(
        vault,
        async (key) => (await chain.read<{ owed: bigint } | undefined>(invoke(vault, 'written_off', key)))?.owed,
      ),
      done.settled,
    );
  }
  return done;
}
