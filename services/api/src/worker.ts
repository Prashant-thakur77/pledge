// Runs the API on Cloudflare Workers, with D1 and a hosted fee relayer. The
// site is served as static files beside it.
import deployment from '../../../deployments/testnet.json' with { type: 'json' };
import { createApp } from './app.ts';
import { payOldest } from './buyer.ts';
import { Chain } from './chain.ts';
import type { Context, Deployment } from './context.ts';
import type { Db, Value } from './db.ts';
import { markLoadTests, sync } from './indexer.ts';
import { keep } from './keeper.ts';
import { keyOf } from './key.ts';
import { PaidCheck, facilitatorAt } from './paid.ts';
import { type Relay, channelsRelay, sponsorRelay, withBackup } from './relay.ts';
import { refill } from './refill.ts';
import { Rpc } from './rpc.ts';
import { tidy } from './tidy.ts';

interface Limiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}
interface D1Statement {
  bind(...args: Value[]): D1Statement;
  all<T>(): Promise<{ results: T[] }>;
}
interface Env {
  DB: { prepare(sql: string): D1Statement; batch(statements: D1Statement[]): Promise<unknown> };
  RELAY_LIMIT: Limiter;
  DEMO_LIMIT: Limiter;
  READ_LIMIT: Limiter;
  RPC_URL: string;
  RELAYER_URL: string;
  X402_FACILITATOR_URL: string;
  CHECK_API_PRICE_USD: string;
  CHECK_PAY_TO: string;
  // Secrets.
  RELAYER_API_KEY: string;
  /** Pays fees when the relayer is down. Optional. */
  SPONSOR_SECRET?: string;
  BINDER_SECRET: string;
  TREASURY_SECRET: string;
  SELLER_SECRET: string;
  /** PEM of the RSA key that signs TEST invoices. */
  TEST_INVOICE_KEY: string;
}

const d1 = ({ DB }: Env): Db => ({
  all: async (sql, ...args) =>
    (
      await DB.prepare(sql)
        .bind(...args)
        .all()
    ).results as never,
  batch: async (statements) => {
    await DB.batch(statements.map(([sql, ...args]) => DB.prepare(sql).bind(...args)));
  },
});

/** Cloudflare's cache in each data centre. Answers stay a week, for when the database fails. */
const edge = () => (caches as unknown as { default: Cache }).default;
const shelf = (key: string) => `https://kept.pledge.invalid/${encodeURIComponent(key)}`;
const kept: Context['kept'] = {
  get: async (key) => (await edge().match(shelf(key)))?.json(),
  put: (key, body) =>
    edge().put(
      shelf(key),
      new Response(JSON.stringify(body), {
        headers: { 'content-type': 'application/json', 'cache-control': 'max-age=604800' },
      }),
    ),
};

let ready: Context | undefined;
let sponsor: Relay | undefined;
/**
 * One relay for the service's own key in each copy of the Worker, so that the calls of that copy wait their turn for the
 * sequence number. Another copy may use the key at the same moment. The network then turns one call away, and the relay
 * makes it again.
 */
const sponsorOf = (env: Env) =>
  env.SPONSOR_SECRET
    ? (sponsor ??= sponsorRelay(new Chain(env.RPC_URL, deployment.passphrase), keyOf(env.SPONSOR_SECRET)))
    : undefined;
/** Built once for every copy of the Worker. */
function context(env: Env): Context {
  return (ready ??= {
    deployment: deployment as Deployment,
    rpcUrl: env.RPC_URL,
    friendbot: 'https://friendbot.stellar.org',
    db: d1(env),
    rpc: new Rpc(env.RPC_URL),
    chain: new Chain(env.RPC_URL, deployment.passphrase),
    // When the outside relayer is down, the service pays the fee from its own testnet key.
    relay: sponsorOf(env)
      ? withBackup(channelsRelay(env.RELAYER_URL, env.RELAYER_API_KEY), sponsorOf(env)!)
      : channelsRelay(env.RELAYER_URL, env.RELAYER_API_KEY),
    demo: {
      binder: keyOf(env.BINDER_SECRET),
      treasury: keyOf(env.TREASURY_SECRET),
      seller: keyOf(env.SELLER_SECRET),
      invoiceKey: env.TEST_INVOICE_KEY,
    },
    paid: new PaidCheck({
      network: 'stellar:testnet',
      payTo: env.CHECK_PAY_TO,
      price: `$${env.CHECK_API_PRICE_USD}`,
      facilitator: facilitatorAt(env.X402_FACILITATOR_URL),
    }),
    kept,
    allow: async (kind, visitor) =>
      (await { relay: env.RELAY_LIMIT, demo: env.DEMO_LIMIT, read: env.READ_LIMIT }[kind].limit({ key: visitor }))
        .success,
  });
}

/** The run that clears finished entries, as written in wrangler.jsonc. The others follow the ledger. */
const HOURLY = '7 * * * *';

const app = createApp((c) => context(c.env as Env));

export default {
  fetch: app.fetch,
  /** The RPC forgets events after a week, so the index may not wait for visitors. */
  async scheduled({ cron }: { cron: string }, env: Env) {
    const { db, rpc, chain, demo } = context(env);
    if (cron === HOURLY) {
      const payer = sponsorOf(env);
      if (payer && demo) {
        const filled = await refill(
          chain,
          payer,
          demo.treasury,
          deployment.tokens.USDC,
          Object.values(deployment.lenders).flat(),
        ).catch((e: unknown) => String(e));
        if (filled) console.log('refill', JSON.stringify(filled));
      }
      // A run may make fifty calls to the network, so the two jobs take turns when there is something to pay.
      if (payer && demo && new Date().getUTCHours() % 2) {
        const paid = await payOldest(db, chain, payer, demo.treasury, deployment).catch((e: unknown) => ({
          paid: [],
          failed: [String(e)],
        }));
        console.log('buyer', JSON.stringify(paid));
        if (paid.paid.length || paid.failed.length) return;
      }
      if (payer)
        console.log('tidy', JSON.stringify(await tidy(db, chain, payer, deployment).catch((e: unknown) => String(e))));
      return;
    }
    const failed = await markLoadTests(db, deployment.load_test_sellers)
      .then(() => sync(db, rpc, deployment.registry, deployment.ledger, 3))
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    // The passport only learns what it is shown: read the invoices that changed. Due dates pass even when the sync fails.
    const relay = sponsorOf(env);
    if (relay && deployment.passport) {
      const kept = await keep(db, relay, deployment.passport, { skip: deployment.load_test_sellers, limit: 3 }).catch(
        (e: unknown) => String(e),
      );
      console.log('keeper', JSON.stringify(kept));
    }
    if (failed) throw failed;
  },
};
