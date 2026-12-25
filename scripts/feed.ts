// Points the register's euro rate at the price guard. Two of the three steward
// keys propose it. After the waiting period, anyone can carry it out.
// Usage: node scripts/feed.ts testnet propose|execute
import type { Config } from '@pledge/sdk';
import { loadDeployment, saveDeployment } from './lib/deployment.ts';
import { networkArg } from './lib/net.ts';
import { Session } from './lib/session.ts';

const s = new Session(networkArg('testnet'));
const { net, d } = s;
const registry = s.as('deployer');
/** The client reads a map as a list of pairs. */
const config = async (): Promise<Config> => {
  const { result } = await registry.config();
  return { ...result, feeds: new Map(result.feeds), tokens: new Map(result.tokens) };
};

if (process.argv[3] === 'propose') {
  if (!s.hasKeys) throw new Error('only the steward of this deployment can propose a change');
  if (!d.price_guard) throw new Error('run node eval/price_guard_check.ts testnet first');
  if (d.feed_change && !d.feed_change.execute_tx) throw new Error('a change is already waiting');
  const now = await config();
  const eur = now.feeds.get('EUR')!;
  if (eur.oracle === d.price_guard) throw new Error('the register already reads the guard');
  const feeds = new Map(
    [...now.feeds].map(([code, feed]) => [code, code === 'EUR' ? { ...feed, oracle: d.price_guard! } : feed] as const),
  );
  await net.fund(s.keys.account('steward'));
  const done = await net.submit(
    [s.keys.account('steward'), s.keys.account('steward2')],
    net.callOp(registry, 'propose', {
      change: { tag: 'SetConfig', values: [{ ...now, feeds }] },
    }),
  );
  const proposal = registry.spec.funcResToNative('propose', done.returnValue!).unwrap() as number;
  const { ready_at } = (await registry.proposal({ id: proposal })).result!;
  const feed_change = {
    currency: 'EUR',
    from: eur.oracle,
    to: d.price_guard,
    proposal,
    ready_at: new Date(Number(ready_at) * 1000).toISOString(),
    propose_tx: done.hash,
  };
  saveDeployment({ ...loadDeployment(net.name), feed_change });
  console.log(feed_change);
} else if (process.argv[3] === 'execute') {
  if (!d.feed_change || d.feed_change.execute_tx) throw new Error('no change is waiting');
  const anyone = await net.fund(s.keys.account('seller'));
  const done = await net.submit(anyone, net.callOp(registry, 'execute', { id: d.feed_change.proposal }));
  if ((await config()).feeds.get('EUR')!.oracle !== d.feed_change.to)
    throw new Error('the register did not take the change');
  saveDeployment({
    ...loadDeployment(net.name),
    feed_change: { ...d.feed_change, execute_tx: done.hash, executed_at: new Date().toISOString() },
  });
  console.log(`The register reads its euro rate from the guard. ${done.hash}`);
} else {
  throw new Error('say propose or execute');
}
