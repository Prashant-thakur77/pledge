// Deploys the EXAMPLE lending apps that a deployment does not have yet, and
// brings the cash of each up to an amount of test USDC from the demo treasury.
// `replace` deploys four new ones and writes the old addresses down. Once the site
// uses the new ones, `collect` brings the cash of the old ones back.
// Usage: node scripts/deploy-lenders.ts [local|testnet] [usdc] [replace|collect]
import { address, i128 } from './lib/contract.ts';
import { loadDeployment, saveDeployment } from './lib/deployment.ts';
import { fill, lenders } from './lib/lenders.ts';
import { call, networkArg } from './lib/net.ts';
import { Session, USDC, usdc } from './lib/session.ts';

const s = Session.withKeys(networkArg());
const todo = process.argv[4];
if (todo === 'collect') {
  const treasury = s.keys.account('treasury');
  for (const app of (s.d.replaced ?? []).flatMap((old) => Object.values(old.lenders ?? {}).flat())) {
    const cash = await s.net.balance(s.d.tokens.USDC, app, treasury.publicKey());
    if (cash > 0n) await s.net.submit(treasury, call(app, 'withdraw', address(treasury.publicKey()), i128(cash)));
    console.log(`${app}  ${usdc(cash)} USDC back`);
  }
  process.exit();
}
if (todo === 'replace' && s.d.lenders) {
  const { lenders: old, ...rest } = loadDeployment(s.net.name);
  saveDeployment({ ...rest, replaced: [...(rest.replaced ?? []), { at: new Date().toISOString(), lenders: old }] });
  delete s.d.lenders;
}
const apps = await lenders(s);
await fill(s, apps, BigInt(Number(process.argv[3] ?? 500)) * USDC);
for (const [kind, ids] of Object.entries(apps))
  ids.forEach((id, i) => console.log(`${kind.padEnd(7)} app ${'AB'[i]}  ${id}`));
