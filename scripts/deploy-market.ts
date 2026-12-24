// Deploys the contracts built on the register that a deployment does not have
// yet: notes, vault, passport and cover pool. None of them can be upgraded, so
// a corrected one gets a new address: name it after --replace, and its old
// address moves to `replaced` in the deployment file.
// Usage: node scripts/deploy-market.ts [local|testnet] [--replace notes vault passport cover]
import { type Deployment, loadDeployment, saveDeployment } from './lib/deployment.ts';
import { MARKET, market } from './lib/market.ts';
import { networkArg } from './lib/net.ts';
import { Session } from './lib/session.ts';

const network = networkArg();
const at = process.argv.indexOf('--replace');
const names = at < 0 ? [] : process.argv.slice(at + 1);
const known = ['notes', 'vault', 'passport', 'cover'] as const;
const unknown = names.filter((n) => !(known as readonly string[]).includes(n));
if (unknown.length) throw new Error(`Cannot replace ${unknown.join(', ')}. Choose from ${known.join(', ')}.`);
Session.withKeys(network);

if (names.length) {
  const d = loadDeployment(network);
  const old: NonNullable<Deployment['replaced']>[number] = { at: new Date().toISOString() };
  for (const n of names as (typeof known)[number][]) {
    if (!d[n]) continue;
    old[n] = d[n];
    delete d[n];
    if (n === 'notes') delete d.note_wasm_hash;
    if (n === 'vault') delete d.vault_seed;
    if (n === 'cover') delete d.cover_seed;
  }
  // The pool reads its passport from its rules, so a new passport needs a new pool.
  if (old.passport && d.cover) throw new Error('Replace the cover pool together with the passport it reads.');
  saveDeployment({ ...d, replaced: [...(d.replaced ?? []), old] });
}

const m = await market(new Session(network));
for (const k of MARKET) console.log(`${k.padEnd(15)} ${m[k]}`);
