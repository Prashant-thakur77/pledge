// M3: instructions needed to check a government signature inside a contract.
// Usage: node eval/bench_rs256.ts [local] [testnet]
import { createPublicKey } from 'node:crypto';
import { xdr } from '@stellar/stellar-sdk';
import { Net, call, read, writeResult, type NetworkName } from '../scripts/lib/net.ts';

const token = read('fixtures/in/nic_published_sample.jwt').toString().trim();
const jwk = createPublicKey(read('fixtures/in/keys/nic_irp1_4DE1544A.pem')).export({ format: 'jwk' });
const args = [
  xdr.ScVal.scvBytes(Buffer.from(token)),
  xdr.ScVal.scvBytes(Buffer.from(jwk.n!, 'base64url')),
];
const wasm = read('target/wasm32v1-none/release/rs256_bench.wasm');
const functions = ['baseline', 'verify', 'verify_limb32', 'verify_parse'];
const chosen = process.argv.slice(2) as NetworkName[];

const results: Record<string, object> = {};
for (const name of chosen.length ? chosen : (['local', 'testnet'] as const)) {
  const net = new Net(name);
  const signer = await net.fundedKey();
  const contract = await net.deploy(signer, wasm);
  const limit = await net.instructionLimit();
  const cost: Record<string, object> = {};
  for (const fn of functions) {
    const sim = await net.simulate(signer.publicKey(), call(contract, fn, ...args));
    const instructions = sim.transactionData.build().resources.instructions;
    cost[fn] = {
      instructions,
      percent_of_limit: Number((100 * instructions / limit).toFixed(2)),
      resource_fee_stroops: Number(sim.minResourceFee),
    };
  }
  const { hash } = await net.submit(signer, call(contract, 'verify_parse', ...args));
  results[name] = { contract, tx_instruction_limit: limit, cost, verify_parse_tx: hash };
}
writeResult('rs256_cost', { token_bytes: token.length, wasm_bytes: wasm.length, networks: results });
