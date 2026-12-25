// Visitors sell invoices to the EXAMPLE lending apps, and in the first round
// nobody pays the apps back. Once an hour the demo treasury refills the emptiest.
import type { Keypair } from '@stellar/stellar-sdk';
import { type Chain, address, i128, invoke } from './chain.ts';
import { KEEP_BACK } from './demo.ts';
import type { Relay } from './relay.ts';

/** An app buys invoices of at most 10 USDC, so this is enough for twenty visitors in an hour. */
export const LOW = 200_0000000n;
export const REFILL = 200_0000000n;

export type Refilled = { app: string; tx: string } | { app: string; error: string } | undefined;

/** Fills one app a run, because a Worker may make a limited number of calls. The treasury keeps its reserve. */
export async function refill(
  chain: Pick<Chain, 'read' | 'signed'>,
  relay: Relay,
  treasury: Keypair,
  token: string,
  apps: readonly string[],
): Promise<Refilled> {
  const holds = (who: string) => chain.read<bigint>(invoke(token, 'balance', address(who)));
  const tills = await Promise.all(apps.map(async (app) => ({ app, has: await holds(app) })));
  const emptiest = tills.filter((t) => t.has < LOW).sort((a, b) => (a.has < b.has ? -1 : 1))[0];
  if (!emptiest) return undefined;
  const { app } = emptiest;
  if ((await holds(treasury.publicKey())) - REFILL < KEEP_BACK)
    return { app, error: 'The demo treasury is at its reserve.' };
  const sent = await relay(
    await chain.signed(invoke(token, 'transfer', address(treasury.publicKey()), address(app), i128(REFILL)), treasury),
  );
  return sent.success ? { app, tx: sent.hash } : { app, error: sent.error };
}
