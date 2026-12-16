// Runs the API on one machine, with SQLite and a local fee sponsor.
// Usage: node src/node.ts local|testnet [port]
import { existsSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { loadDeployment } from '../../../scripts/lib/deployment.ts';
import { loadKeys } from '../../../scripts/lib/keys.ts';
import { networkArg, networks, root } from '../../../scripts/lib/net.ts';
import { createApp } from './app.ts';
import { Chain } from './chain.ts';
import type { Context } from './context.ts';
import { sync } from './indexer.ts';
import { channelsRelay, sponsorRelay } from './relay.ts';
import { Rpc } from './rpc.ts';
import { openSqlite } from './sqlite.ts';

if (existsSync(`${root}.env`)) process.loadEnvFile(`${root}.env`);
const name = networkArg();
const deployment = loadDeployment(name) as unknown as Context['deployment'];
const keys = loadKeys(name);
const { rpcUrl, passphrase } = networks[name];
const chain = new Chain(rpcUrl, passphrase);
const { RELAYER_URL, RELAYER_API_KEY, INDEXER_DB_URL } = process.env;

const context: Context = {
  deployment,
  rpcUrl,
  db: openSqlite(INDEXER_DB_URL || `${root}.local/${name}-${deployment.registry.slice(0, 8)}.db`),
  rpc: new Rpc(rpcUrl),
  chain,
  relay: name === 'testnet' && RELAYER_API_KEY
    ? channelsRelay(RELAYER_URL || 'https://channels.openzeppelin.com/testnet', RELAYER_API_KEY)
    : sponsorRelay(chain, keys.account('deployer')),
  demo: { binder: keys.account('binder'), treasury: keys.account('treasury'), invoiceKey: keys.testInvoiceKey },
  allow: async () => true,
};

const port = Number(process.argv[3] ?? 8787);
serve({ fetch: createApp(() => context).fetch, port }, () => console.log(`API for ${name} on http://localhost:${port}`));

const update = () => sync(context.db, context.rpc, deployment.registry, deployment.ledger, 50).catch((e) => console.error(e.message));
await update();
setInterval(update, 10_000);
