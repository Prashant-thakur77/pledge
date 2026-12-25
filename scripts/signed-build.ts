// Fetches the code of each deployed contract from the ledger and asks GitHub's
// signed build records who built it.
// Usage: node scripts/signed-build.ts     (needs the GitHub command line tool, signed in)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { Net, root, writeResult } from './lib/net.ts';

const REPO = 'Prashant-thakur77/pledge';
const WORKFLOW = `${REPO}/.github/workflows/ci.yml`;
interface Record {
  verificationResult: { signature: { certificate: { sourceRepositoryDigest: string; runInvocationURI: string } } };
}

const net = new Net('testnet');
const { contracts } = JSON.parse(readFileSync(`${root}eval/results/wasm_match.json`, 'utf8')) as {
  contracts: { name: string; contract: string }[];
};
const dir = mkdtempSync(`${tmpdir()}/signed-`);
const rows = [];
for (const { name, contract } of contracts) {
  const file = `${dir}/${contract}.wasm`;
  writeFileSync(file, await net.server.getContractWasmByContractId(contract));
  try {
    const out = execFileSync(
      'gh',
      [
        'attestation',
        'verify',
        file,
        '--repo',
        REPO,
        '--signer-workflow',
        WORKFLOW,
        '--source-ref',
        'refs/heads/main',
        '--format',
        'json',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const { certificate } = (JSON.parse(out) as Record[])[0]!.verificationResult.signature;
    rows.push({
      name,
      contract,
      signed: true,
      commit: certificate.sourceRepositoryDigest,
      run: certificate.runInvocationURI,
    });
  } catch (e) {
    const why = String((e as { stderr?: string }).stderr ?? e);
    // Only a missing record is an answer. Anything else is a failure of this check.
    if (!/no attestations found|HTTP 404/i.test(why)) throw e;
    rows.push({ name, contract, signed: false });
  }
  console.log(`${rows.at(-1)!.signed ? 'signed    ' : 'NOT SIGNED'}  ${name}`);
}
rmSync(dir, { recursive: true });
const signed = rows.filter((r) => r.signed).length;
writeResult('signed_build', {
  network: 'testnet',
  repository: REPO,
  workflow: WORKFLOW,
  contracts: rows,
  signed,
  total: rows.length,
});
console.log(`GitHub built and signed the code of ${signed} of ${rows.length} contracts`);
