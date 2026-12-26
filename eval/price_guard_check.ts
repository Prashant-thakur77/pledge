// The price guard, contracts/price-guard, on the real testnet feeds of two
// providers, and the same guard with a MOCK feed that lies.
// Usage: node eval/price_guard_check.ts testnet
import { Address, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { explorerLink } from '@pledge/sdk';
import { loadDeployment, saveDeployment } from '../scripts/lib/deployment.ts';
import { call, networkArg, wasm, writeResult } from '../scripts/lib/net.ts';
import { EUR_SOURCES, GUARD_RULES, type GuardSource, guardRules, other } from '../scripts/lib/price-guard.ts';
import { Session } from '../scripts/lib/session.ts';

const s = Session.withKeys(networkArg('testnet'));
const { net, d } = s;
if (net.name !== 'testnet') throw new Error('the feeds of Reflector and Chainlink are on testnet only');

const deployer = await net.fund(s.keys.account('deployer'));
const code = wasm('price_guard');
let guard = d.price_guard;
if (!guard) {
  guard = await net.deploy(deployer, code, [guardRules(EUR_SOURCES)]);
  await net.rent(deployer, await net.entriesOf(guard), 60);
  saveDeployment({ ...loadDeployment(net.name), price_guard: guard });
}

const reader = deployer.publicKey();
const view = async (id: string, fn: string, ...args: xdr.ScVal[]) => {
  const sim = await net.simulate(reader, call(id, fn, ...args));
  return { value: scValToNative(sim.result!.retval), instructions: sim.transactionData.build().resources.instructions };
};
type Price = { price: bigint; timestamp: bigint } | null;
type Answer = { provider: string; counted: boolean; price: bigint; timestamp: bigint };
const usd = (p: bigint) => Number(p) / 1e14;

async function read(id: string, sources: GuardSource[]) {
  const answers = (await view(id, 'answers', other('EUR'))).value as Answer[];
  const { value, instructions } = await view(id, 'lastprice', other('EUR'));
  const price = value as Price;
  const seen = answers.filter((a) => a.counted).map((a) => usd(a.price));
  return {
    sources: answers.map((a, i) => ({
      name: sources[i]!.name,
      contract: sources[i]!.contract,
      counted: a.counted,
      usd: usd(a.price),
      age_seconds: a.counted ? Math.round(Date.now() / 1000) - Number(a.timestamp) : null,
    })),
    spread_bps: Math.round((Math.max(...seen) / Math.min(...seen) - 1) * 1e6) / 100,
    price: price && usd(price.price),
    instructions,
  };
}
const real = await read(guard, EUR_SOURCES);
console.log(real);
if (!real.price) throw new Error('the real feeds gave no price');

// A copy of the guard with one more provider, a MOCK that says twice the price.
const liar: GuardSource = {
  provider: 'mock',
  name: 'MOCK, set by hand to twice the price',
  contract: '',
  feed: { sep40: 'EUR' },
  decimals: 14,
  max_age: 1_800,
};
liar.contract = await net.deploy(deployer, wasm('mock_oracle'), [Address.fromString(reader).toScVal()]);
const lie = await net.submit(
  deployer,
  call(
    liar.contract,
    'set_fixed',
    other('EUR'),
    nativeToScVal(BigInt(Math.round(real.price * 2 * 1e6)) * 100_000_000n, { type: 'i128' }),
  ),
);
const copy = await net.deploy(deployer, code, [guardRules([...EUR_SOURCES, liar])]);
const lied = await read(copy, [...EUR_SOURCES, liar]);
console.log(lied);
if (lied.price !== null) throw new Error('the guard believed a feed that lies');

writeResult('price_guard', {
  network: net.name,
  contract: guard,
  link: explorerLink('contract', guard),
  rules: GUARD_RULES,
  real,
  with_a_lying_feed: { contract: copy, mock: liar.contract, mock_tx: lie.hash, ...lied },
});
