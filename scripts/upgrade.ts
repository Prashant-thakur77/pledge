// Replaces the code of a deployed registry. Two of the three steward keys
// propose it. After the waiting period, anyone can carry it out.
// Usage: node scripts/upgrade.ts [local|testnet] propose|execute [transaction]
// If somebody else was faster, give the transaction that carried it out.
import { createHash } from 'node:crypto';
import { loadDeployment, saveDeployment } from './lib/deployment.ts';
import { networkArg, wasm } from './lib/net.ts';
import { Session } from './lib/session.ts';

const s = new Session(networkArg());
const { net, d } = s;
const registry = s.as('deployer');
const upgrades = d.upgrades ?? [];
const waiting = upgrades.find((u) => !u.execute_tx);

if (process.argv[3] === 'propose') {
  if (!s.hasKeys) throw new Error('only the steward of this deployment can propose a change');
  if (waiting) throw new Error('an upgrade is already waiting');
  const code = wasm('pledge_registry');
  const wasm_hash = createHash('sha256').update(code).digest('hex');
  if (wasm_hash === d.wasm_hash) throw new Error('this code is already running');
  const deployer = await net.fund(s.keys.account('deployer'));
  await net.upload(deployer, code);
  const done = await net.submit(
    [s.keys.account('steward'), s.keys.account('steward2')],
    net.callOp(registry, 'propose', {
      change: { tag: 'Upgrade', values: [Buffer.from(wasm_hash, 'hex')] },
    }),
  );
  const proposal = registry.spec.funcResToNative('propose', done.returnValue!).unwrap() as number;
  const { ready_at } = (await registry.proposal({ id: proposal })).result!;
  const upgrade = {
    wasm_hash,
    replaces: d.wasm_hash,
    proposal,
    ready_at: new Date(Number(ready_at) * 1000).toISOString(),
    propose_tx: done.hash,
  };
  saveDeployment({ ...loadDeployment(net.name), upgrades: [...upgrades, upgrade] });
  console.log(upgrade);
} else if (process.argv[3] === 'execute') {
  if (!waiting) throw new Error('no upgrade is waiting');
  const running = async () =>
    createHash('sha256')
      .update(await net.server.getContractWasmByContractId(d.registry))
      .digest('hex');
  const done = await s.carryOut(waiting.proposal, async () => (await running()) === waiting.wasm_hash, process.argv[4]);
  const { result: version } = await registry.version();
  const over = { ...waiting, ...done };
  saveDeployment({
    ...loadDeployment(net.name),
    wasm_hash: waiting.wasm_hash,
    upgrades: upgrades.map((u) => (u === waiting ? over : u)),
  });
  console.log(`The registry runs version ${version}. ${done.execute_tx}`);
} else {
  throw new Error('say propose or execute');
}
