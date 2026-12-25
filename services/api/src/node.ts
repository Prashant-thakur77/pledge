// Runs the API on one machine, with SQLite and a local fee sponsor.
// Usage: node src/node.ts local|testnet [port]
import { existsSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { loadDeployment } from '../../../scripts/lib/deployment.ts';
import { loadKeys } from '../../../scripts/lib/keys.ts';
import { networkArg, networks, root } from '../../../scripts/lib/net.ts';
import { createApp } from './app.ts';
import { payOldest } from './buyer.ts';
import { Chain } from './chain.ts';
import type { Context } from './context.ts';
import { markLoadTests, sync } from './indexer.ts';
import { keep } from './keeper.ts';
import { keyOf } from './key.ts';
import { PaidCheck, facilitatorAt } from './paid.ts';
import { channelsRelay, sponsorRelay, withBackup } from './relay.ts';
import { Rpc } from './rpc.ts';
import { openSqlite } from './sqlite.ts';
import { tidy } from './tidy.ts';

if (existsSync(`${root}.env`)) process.loadEnvFile(`${root}.env`);
const name = networkArg();
const deployment = loadDeployment(name) as unknown as Context['deployment'];
const keys = loadKeys(name);
const { rpcUrl, friendbot, passphrase } = networks[name];
const signer = (role: Parameters<typeof keys.account>[0]) => keyOf(keys.account(role).secret());
const chain = new Chain(rpcUrl, passphrase);
const sponsor = sponsorRelay(chain, signer('deployer'));
const { RELAYER_URL, RELAYER_API_KEY, INDEXER_DB_URL, X402_FACILITATOR_URL, CHECK_API_PRICE_USD } = process.env;

const context: Context = {
  deployment,
  rpcUrl,
  friendbot,
  db: openSqlite(INDEXER_DB_URL || `${root}.local/${name}-${deployment.registry.slice(0, 8)}.db`),
  rpc: new Rpc(rpcUrl),
  chain,
  // As on the live site: when the outside relayer is down, the service pays the fee from its own testnet key.
  relay:
    name === 'testnet' && RELAYER_API_KEY
      ? withBackup(channelsRelay(RELAYER_URL || 'https://channels.openzeppelin.com/testnet', RELAYER_API_KEY), sponsor)
      : sponsor,
  demo: {
    binder: signer('binder'),
    treasury: signer('treasury'),
    seller: signer('seller'),
    invoiceKey: keys.testInvoiceKey,
  },
  ...(name === 'testnet' && {
    paid: new PaidCheck({
      network: 'stellar:testnet',
      payTo: keys.account('payee').publicKey(),
      price: `$${CHECK_API_PRICE_USD || '0.001'}`,
      facilitator: facilitatorAt(X402_FACILITATOR_URL || 'https://x402.org/facilitator'),
    }),
  }),
  allow: async () => true,
};

const app = createApp(() => context);
// The exported site has one .html file per page.
const site = `${root}apps/web/out`;
if (existsSync(site)) {
  const page = (path: string) =>
    path === '/' ? '/index.html' : /\.\w+$/.test(path) ? path : `${path.replace(/\/$/, '')}.html`;
  app.get('*', serveStatic({ root: site, rewriteRequestPath: page }));
  app.get('*', serveStatic({ root: site, rewriteRequestPath: () => '/404.html' }));
}
const port = Number(process.argv[3] ?? 8787);
serve({ fetch: app.fetch, port }, () => console.log(`Running against ${name} on http://localhost:${port}`));

// On testnet the hosted service keeps the passport; elsewhere this one does.
const passport = name !== 'testnet' && typeof deployment.passport === 'string' ? deployment.passport : undefined;
// It pays from the same account as the visitors' calls, so it must share their relay: two would use the same sequence number.
const update = () =>
  markLoadTests(context.db, deployment.load_test_sellers)
    .then(() => sync(context.db, context.rpc, deployment.registry, deployment.ledger, 50))
    .then(() =>
      passport ? keep(context.db, context.relay, passport, { skip: deployment.load_test_sellers }) : undefined,
    )
    .catch((e: Error) => console.error(e.message));
/** Runs `work` again `ms` after it ends, so that a slow run never meets the next one. */
const repeat = (work: () => Promise<unknown>, ms: number) =>
  setTimeout(() => void work().finally(() => repeat(work, ms)), ms);
await update();
repeat(update, 10_000);
if (passport)
  repeat(
    () =>
      tidy(context.db, chain, context.relay, deployment)
        .then(() => payOldest(context.db, chain, context.relay, context.demo!.treasury, deployment))
        .catch((e: Error) => console.error(e.message)),
    600_000,
  );
