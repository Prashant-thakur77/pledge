// Deploys the EXAMPLE lending apps that a deployment does not have yet, and
// brings the cash of each up to an amount of test USDC from the demo treasury.
// Usage: node scripts/deploy-lenders.ts [local|testnet] [usdc]
import { fill, lenders } from './lib/lenders.ts';
import { networkArg } from './lib/net.ts';
import { Session, USDC } from './lib/session.ts';

const s = Session.withKeys(networkArg());
const apps = await lenders(s);
await fill(s, apps, BigInt(Number(process.argv[3] ?? 500)) * USDC);
for (const [kind, ids] of Object.entries(apps)) ids.forEach((id, i) => console.log(`${kind.padEnd(7)} app ${'AB'[i]}  ${id}`));
