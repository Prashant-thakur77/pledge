// Many accounts working side by side, for runs with thousands of transactions.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { Asset, Keypair, Operation } from '@stellar/stellar-sdk';
import { registryError } from '@pledge/sdk';
import { root, sleep } from '../../scripts/lib/net.ts';
import { type Session, USDC, usdc } from '../../scripts/lib/session.ts';

/** One group of accounts. Nothing it does waits for another group. */
export interface Lane {
  seller: Keypair;
  a: Keypair;
  b: Keypair;
}

/** Opens `n` lanes and gives `a` and `b` at least `money`. Accounts are reused. */
export async function openLanes(s: Session, n: number, money: bigint): Promise<Lane[]> {
  const file = `${root}.local/lanes-${s.net.name}.json`;
  const saved = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as string[]) : [];
  while (saved.length < n * 3) saved.push(Keypair.random().secret());
  writeFileSync(file, JSON.stringify(saved), { mode: 0o600 });
  const keys = saved.slice(0, n * 3).map((k) => Keypair.fromSecret(k));

  const asset = new Asset('USDC', s.d.usdc_issuer);
  const held = new Map<string, bigint | undefined>();
  await inParallel(keys, 5, async (k) => {
    await persist(() => s.net.fund(k));
    held.set(k.publicKey(), await persist(() => s.usdcBalance(k.publicKey())));
  });
  const groups = Array.from({ length: Math.ceil(n / 5) }, (_, i) => keys.slice(i * 15, i * 15 + 15));
  for (const group of groups) {
    const missing = group.filter((k) => held.get(k.publicKey()) === undefined);
    // Each account signs for its own trustline.
    if (missing.length) {
      await s.net.submit(
        [s.keys.account('deployer'), ...missing],
        ...missing.map((k) => Operation.changeTrust({ asset, source: k.publicKey() })),
      );
    }
  }
  const poor = keys.filter((k, i) => i % 3 > 0 && (held.get(k.publicKey()) ?? 0n) < money);
  const total = poor.reduce((sum, k) => sum + money - (held.get(k.publicKey()) ?? 0n), 0n);
  if (total > 0n) {
    // Not the treasury, which belongs to the visitors of the demo.
    const purse = await s.fund(s.keys.account('deployer'), total);
    for (let i = 0; i < poor.length; i += 50) {
      await s.net.submit(
        purse,
        ...poor.slice(i, i + 50).map((k) =>
          Operation.payment({
            asset,
            destination: k.publicKey(),
            amount: (Number(money - (held.get(k.publicKey()) ?? 0n)) / Number(USDC)).toFixed(7),
          }),
        ),
      );
    }
    console.log(`Gave ${poor.length} accounts ${usdc(total)} USDC in total`);
  }
  return Array.from({ length: n }, (_, i) => ({ seller: keys[i * 3]!, a: keys[i * 3 + 1]!, b: keys[i * 3 + 2]! }));
}

export async function inParallel<T>(
  items: readonly T[],
  workers: number,
  run: (item: T, index: number) => Promise<unknown>,
): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(workers, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await run(items[i]!, i);
      }
    }),
  );
}

/** Network trouble, as opposed to an answer. */
const trouble = (e: unknown) =>
  registryError(e) === undefined &&
  /fetch failed|timeout|ECONN|socket|429|502|503|504|TRY_AGAIN|Too Many|rejected|NOT_FOUND|network|queue full|retry later/i.test(
    `${e instanceof Error ? `${e.name} ${e.message} ${String(e.cause ?? '')}` : JSON.stringify(e)}`,
  );

/** Repeats a read or a simulation until the network answers. */
export async function persist<T>(run: () => Promise<T>, attempts = 8): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await run();
    } catch (e) {
      if (!trouble(e) || i === attempts) throw e;
      await sleep(1000 * i);
    }
  }
}

/**
 * Sends a transaction. After network trouble it first looks whether the
 * transaction took effect, so that nothing is done twice.
 */
export async function once<T>(
  run: () => Promise<T>,
  happened: () => Promise<boolean>,
  attempts = 6,
): Promise<T | undefined> {
  for (let i = 1; ; i++) {
    try {
      return await run();
    } catch (e) {
      const unsure = trouble(e) || /^failed: |NOT_FOUND|^rejected/.test(e instanceof Error ? e.message : '');
      if (!unsure || i === attempts) throw e;
      await sleep(6000);
      if (await persist(happened)) return undefined;
    }
  }
}

/**
 * One account's view of a network whose servers are not all equally up to date.
 * An answer from before the account's last change is asked for again.
 */
export class Follower {
  /** The ledger of the last change. */
  since = 0;
  repeated = 0;
  #seen = 0;

  async current<T extends { simulation?: unknown }>(run: () => Promise<T>): Promise<T> {
    for (let i = 0; ; i++) {
      const tx = await persist(run);
      const { latestLedger } = tx.simulation as { latestLedger: number };
      this.#seen = latestLedger;
      if (latestLedger >= this.since) return tx;
      this.repeated++;
      if (i === 10) throw new Error(`the server stayed at ledger ${latestLedger}, before ${this.since}`);
      await sleep(1500);
    }
  }

  /** Sends a change once, and remembers the ledger that holds it. */
  async change<T extends { ledger: number }>(
    run: () => Promise<T>,
    happened: () => Promise<boolean>,
  ): Promise<T | undefined> {
    const sent = await once(run, happened);
    this.since = sent?.ledger ?? this.#seen;
    return sent;
  }
}

/** A generator with a fixed seed, so that a run can be repeated. */
export function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return { next, int: (from: number, below: number) => from + Math.floor(next() * (below - from)) };
}
