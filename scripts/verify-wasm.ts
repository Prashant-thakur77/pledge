// Checks that the code running on testnet is the code this repository builds.
// For each contract the project deployed, fetches its Wasm from the ledger and compares
// its SHA-256 with the file `stellar contract build` makes here.
//   node scripts/verify-wasm.ts            read the chain, write eval/results/wasm_match.json
//   node scripts/verify-wasm.ts --offline  compare the build with the hashes recorded in deployments/
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { loadDeployment } from './lib/deployment.ts';
import { Net, root, writeResult } from './lib/net.ts';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const built = (name: string) => {
  const path = `${root}target/wasm32v1-none/release/${name}.wasm`;
  return existsSync(path) ? sha(readFileSync(path)) : null;
};

const d = loadDeployment('testnet');
const offline = process.argv.includes('--offline');

if (offline) {
  const pairs: [string, string, string | undefined][] = [
    ['register', 'pledge_registry', d.upgrades?.at(-1)?.wasm_hash ?? d.wasm_hash],
    ['receivable note', 'pledge_note', d.note_wasm_hash],
  ];
  let bad = 0;
  for (const [label, file, recorded] of pairs) {
    const local = built(file);
    const ok = !!local && local === recorded;
    if (!ok) bad++;
    console.log(`${ok ? 'same' : 'DIFFERENT'}  ${label}: built ${local ?? 'missing'}, recorded ${recorded ?? 'none'}`);
  }
  process.exit(bad ? 1 : 0);
}

const accounts = JSON.parse(readFileSync(`${root}eval/results/accounts_testnet.json`, 'utf8')).contracts ?? {};
const contracts: [string, string, string | undefined][] = [
  ['Register', 'pledge_registry', d.registry],
  ['Payment passport', 'pledge_passport', d.passport],
  ['Cover pool', 'pledge_cover', d.cover],
  ['Invoice vault', 'pledge_vault', d.vault],
  ['Receivable notes, factory', 'pledge_notes', d.notes],
  ['Local-currency payment', 'pledge_local_pay', d.local_pay],
  ['Price guard', 'price_guard', d.price_guard],
  ['Lending app A, its own list only (EXAMPLE)', 'example_lender', d.lenders?.alone[0]],
  ['Lending app B, its own list only (EXAMPLE)', 'example_lender', d.lenders?.alone[1]],
  ['Lending app A, with the register (EXAMPLE)', 'example_lender', d.lenders?.shared[0]],
  ['Lending app B, with the register (EXAMPLE)', 'example_lender', d.lenders?.shared[1]],
  ['Rupee rate (MOCK)', 'mock_oracle', d.mock_oracle],
  ['Agent account', 'agent_account', accounts.agent_account],
  ['Post-quantum account', 'pq_account', accounts.pq_account],
];

const unbuilt = [...new Set(contracts.filter(([, file, id]) => id && !built(file)).map(([, file]) => file))];
if (unbuilt.length) {
  console.error(
    `Nothing to compare with: ${unbuilt.join(', ')} ${unbuilt.length > 1 ? 'are' : 'is'} not built here. Run \`pnpm build:contracts\` first.`,
  );
  process.exit(1);
}

const net = new Net('testnet');
/** Code that the register's governance has announced and not yet put in place. */
const waiting = d.upgrades?.find((u) => !u.execute_tx)?.wasm_hash;
const rows = [];
for (const [name, file, id] of contracts) {
  if (!id) continue;
  const chain = sha(await net.server.getContractWasmByContractId(id));
  const local = built(file);
  const proposed = id === d.registry && local === waiting;
  rows.push({
    name,
    contract: id,
    wasm: `${file}.wasm`,
    on_chain: chain,
    built_here: local,
    same: chain === local,
    ...(proposed && { proposed }),
  });
  console.log(
    `${chain === local ? 'same     ' : proposed ? 'PROPOSED ' : 'DIFFERENT'}  ${name}: chain ${chain.slice(0, 16)}, built ${local?.slice(0, 16) ?? 'missing'}`,
  );
}
const same = rows.filter((r) => r.same).length;
if (rows.some((r) => !r.same && !r.proposed)) {
  console.error(
    'Some code on testnet is not what this folder builds, so nothing was recorded. Another version of Rust or of stellar-cli also gives other bytes; CI builds with the ones in rust-toolchain.toml and .github/workflows/ci.yml.',
  );
  process.exit(1);
}
writeResult('wasm_match', { network: 'testnet', contracts: rows, same, total: rows.length });
console.log(`${same} of ${rows.length} contracts run the code built from this commit`);
