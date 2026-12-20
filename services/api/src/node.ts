// Runs the API on one machine, with SQLite and a local fee sponsor.
// Usage: node src/node.ts local|testnet [port]
import { existsSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { loadDeployment } from '../../../scripts/lib/deployment.ts';
import { loadKeys } from '../../../scripts/lib/keys.ts';
import { networkArg, networks, root } from '../../../scripts/lib/net.ts';
import { createApp } from './app.ts';
import { Chain } from './chain.ts';
import type { Context } from './context.ts';
import { sync } from './indexer.ts';
import { keep } from './keeper.ts';
import { PaidCheck, facilitatorAt } from './paid.ts';
import { channelsRelay, sponsorRelay } from './relay.ts';
import { Rpc } from './rpc.ts';
import { openSqlite } from './sqlite.ts';

if (existsSync(`${root}.env`)) process.loadEnvFile(`${root}.env`);
const name = networkArg();
const deployment = loadDeployment(name) as unknown as Context['deployment'];
const keys = loadKeys(name);
const { rpcUrl, friendbot, passphrase } = networks[name];
const chain = new Chain(rpcUrl, passphrase);
const { RELAYER_URL, RELAYER_API_KEY, INDEXER_DB_URL, X402_FACILITATOR_URL, CHECK_API_PRICE_USD } = process.env;

const context: Context = {
  deployment,
  rpcUrl,
  friendbot,
  db: openSqlite(INDEXER_DB_URL || `${root}.local/${name}-${deployment.registry.slice(0, 8)}.db`),
  rpc: new Rpc(rpcUrl),
  chain,
  relay: name === 'testnet' && RELAYER_API_KEY
    ? channelsRelay(RELAYER_URL || 'https://channels.openzeppelin.com/testnet', RELAYER_API_KEY)
    : sponsorRelay(chain, keys.account('deployer')),
  demo: {
    binder: keys.account('binder'), treasury: keys.account('treasury'), seller: keys.account('seller'),
    invoiceKey: keys.testInvoiceKey,
  },
  ...(name === 'testnet' && {
    paid: new PaidCheck({
      network: 'stellar:testnet', payTo: keys.account('payee').publicKey(), price: `$${CHECK_API_PRICE_USD || '0.001'}`,
      facilitator: facilitatorAt(X402_FACILITATOR_URL || 'https://x402.org/facilitator'),
    }),
  }),
  allow: async () => true,
};

const app = createApp(() => context);
// The exported site has one .html file per page.
const site = `${root}apps/web/out`;
if (existsSync(site)) {
  const page = (path: string) => (path === '/' ? '/index.html' : /\.\w+$/.test(path) ? path : `${path.replace(/\/$/, '')}.html`);
  app.get('*', serveStatic({ root: site, rewriteRequestPath: page }));
  app.get('*', serveStatic({ root: site, rewriteRequestPath: () => '/404.html' }));
}
const port = Number(process.argv[3] ?? 8787);
serve({ fetch: app.fetch, port }, () => console.log(`Running against ${name} on http://localhost:${port}`));

// On testnet the hosted service keeps the passport; elsewhere this one does.
const passport = name !== 'testnet' && typeof deployment.passport === 'string' ? deployment.passport : undefined;
const keeper = passport ? sponsorRelay(chain, keys.account('deployer')) : undefined;
const update = () => sync(context.db, context.rpc, deployment.registry, deployment.ledger, 50)
  .then(() => (passport ? keep(context.db, keeper!, passport, { skip: deployment.load_test_sellers }) : undefined))
  .catch((e) => console.error(e.message));
await update();
setInterval(update, 10_000);
