// Starts everything on this machine: a local Stellar network in Docker, the
// contracts, test invoices, the index, the API and the site.
// Needs Node 22.18 or later and Docker. Rust is only needed to change the contracts.
// Usage: pnpm demo (set PORT to use another port than 3000)
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import testnet from '../deployments/testnet.json' with { type: 'json' };
import { loadDeployment } from './lib/deployment.ts';
import { Net, networks, root, sleep } from './lib/net.ts';

const CONTAINER = 'pledge-local';
const PORT = process.env.PORT ?? '3000';
const run = (...args: string[]) =>
  execFileSync('node', args, {
    cwd: root,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, NODE_NO_WARNINGS: '1' },
  });
const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8' });
const step = (text: string) => console.log(`• ${text}`);
function stop(text: string): never {
  console.error(text);
  process.exit(1);
}
const free = (port: number) =>
  new Promise<boolean>((done) => {
    const probe = createServer()
      .once('error', () => done(false))
      .once('listening', () => probe.close(() => done(true)));
    probe.listen(port, '127.0.0.1');
  });

// Before anything is downloaded.
if (!(await free(Number(PORT)))) stop(`Port ${PORT} is taken by another program. Choose another: PORT=3100 pnpm demo`);

// 1. The network.
const answers = () =>
  fetch(networks.local.friendbot.replace('/friendbot', '/rpc'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"jsonrpc":"2.0","id":1,"method":"getHealth"}',
  }).then(
    (r) => r.ok && r.json().then((j) => (j as { result?: { status: string } }).result?.status === 'healthy'),
    () => false,
  );
if (!(await answers())) {
  if (docker('info').status !== 0)
    stop(
      'This needs Docker, which is not running. Start it and run pnpm demo again, or run pnpm start: the same site on testnet, without Docker.',
    );
  step('Starting a local Stellar network (the first time downloads about 1.6 GB)');
  if (docker('start', CONTAINER).status !== 0) {
    if (!(await free(8000)))
      stop(
        'Port 8000 is taken by another program, and the local network needs it. Stop that program and run pnpm demo again.',
      );
    const made = spawnSync(
      'docker',
      [
        'run',
        '-d',
        '--name',
        CONTAINER,
        '-p',
        '127.0.0.1:8000:8000',
        'stellar/quickstart:testing',
        '--local',
        '--limits',
        'testnet',
        '--enable',
        'rpc,horizon',
      ],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    );
    if (made.status !== 0) stop('Docker could not start the network. Its message is above.');
  }
  for (let i = 0; !(await answers()); i++) {
    if (i === 150) stop(`The local network did not answer within five minutes. Look at: docker logs ${CONTAINER}`);
    await sleep(2000);
  }
}
const net = new Net('local');
// Friendbot comes up after the RPC.
for (let i = 0; ; i++) {
  if (
    await net.fundedKey().then(
      () => true,
      () => false,
    )
  )
    break;
  if (i === 60)
    stop(
      `The local network cannot create accounts yet. Wait a minute and run pnpm demo again, or look at: docker logs ${CONTAINER}`,
    );
  await sleep(2000);
}

// 2. The contracts. Without a Rust toolchain, use the code that testnet runs.
const built = `${root}target/wasm32v1-none/release`;
const fromTestnet: Record<string, (server: Net['server']) => Promise<Uint8Array>> = {
  pledge_registry: (sv) => sv.getContractWasmByHash(testnet.upgrades?.at(-1)?.wasm_hash ?? testnet.wasm_hash, 'hex'),
  mock_oracle: (sv) => sv.getContractWasmByContractId(testnet.mock_oracle),
  pledge_note: (sv) => sv.getContractWasmByHash(testnet.note_wasm_hash, 'hex'),
  pledge_notes: (sv) => sv.getContractWasmByContractId(testnet.notes),
  pledge_vault: (sv) => sv.getContractWasmByContractId(testnet.vault),
  pledge_passport: (sv) => sv.getContractWasmByContractId(testnet.passport),
  pledge_cover: (sv) => sv.getContractWasmByContractId(testnet.cover),
  example_lender: (sv) => sv.getContractWasmByContractId(testnet.lenders.shared[0]!),
};
const missing = Object.keys(fromTestnet).filter((name) => !existsSync(`${built}/${name}.wasm`));
if (missing.length) {
  step('Fetching the contract code from testnet');
  const { server } = new Net('testnet');
  mkdirSync(built, { recursive: true });
  for (const name of missing) writeFileSync(`${built}/${name}.wasm`, await fromTestnet[name]!(server));
}

const live = async () => {
  try {
    await net.server.getContractWasmByContractId(loadDeployment('local').registry);
    return true;
  } catch {
    return false;
  }
};
if (!(await live())) {
  step('Deploying the contracts');
  run('scripts/deploy.ts', 'local');
}
step('Adding test invoices');
run('scripts/seed.ts', 'local');
const { vault, cover } = loadDeployment('local');
if (!vault || !cover) {
  step('Deploying the notes, the vault, the payment record and the cover pool');
  run('scripts/deploy-market.ts', 'local');
}
for (const [pool, amount] of [
  ['vault', '200'],
  ['cover', '500'],
] as const) {
  if (!loadDeployment('local')[`${pool}_seed`]) run('scripts/seed-market.ts', 'local', pool, amount);
}
if (!loadDeployment('local').lenders) {
  step('Deploying the four example lending apps');
  run('scripts/deploy-lenders.ts', 'local', '200');
}

// 3. The site.
process.argv[2] = 'local';
process.argv[3] = PORT;
await import('../services/api/src/node.ts');
console.log(`
  Home       http://localhost:${PORT}
  Twice      http://localhost:${PORT}/twice
  Seller     http://localhost:${PORT}/seller
  Financier  http://localhost:${PORT}/factor
  Buyer      http://localhost:${PORT}/buyer
  Explorer   http://localhost:${PORT}/explorer

  Stop with Ctrl+C. The network keeps running: docker rm -f ${CONTAINER}
`);
