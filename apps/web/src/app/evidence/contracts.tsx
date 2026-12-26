// Which contracts run on testnet, what code they run, and the changes that are public.
import deployment from '../../../../../deployments/testnet.json';
import { TxLink as Tx } from '@/components/audit';
import { explorerLink } from '@pledge/sdk';
import { Fold } from '@/components/run';
import { accountsTestnet as acc, localPay as lp, noteMarket as nm, signedBuild, wasmMatch } from '@/lib/results';
import { Out, Section, minute } from './parts';

/** A change to the register that waits two days in public before anyone can carry it out. */
export interface Change {
  wasm_hash?: string;
  propose_tx: string;
  ready_at: string;
  execute_tx?: string;
}

const upgrades: Change[] = deployment.upgrades;

interface Seed {
  usdc: string;
  txs: string[];
}
/** Missing until a new vault or pool has been given money. */
const { vault_seed: vaultSeed, cover_seed: coverSeed } = deployment as { vault_seed?: Seed; cover_seed?: Seed };

/** How many of our contracts run exactly the code in this repository. */
export const ours = { all: wasmMatch.contracts.length, same: wasmMatch.contracts.filter((c) => c.same).length };

const OTHERS: [string, string | null][] = [
  ['EURC (Circle)', deployment.tokens.EURC],
  ['Exchange rates (Reflector)', deployment.reflector_fx],
  ['Rupee rate (MOCK)', deployment.mock_oracle],
  ['Price guard', deployment.price_guard],
  ['Receivable notes, factory', deployment.notes],
  ['Invoice vault', deployment.vault],
  ['Payment passport', deployment.passport],
  ['Cover pool', deployment.cover],
  ['Local-currency payment', lp.contracts.local_pay],
  ['Rupee token (MOCK)', lp.contracts.local_token],
  ['Exchange router (Soroswap)', nm.soroswap.router],
  ['Agent account', acc.contracts.agent_account],
  ['Post-quantum account', acc.contracts.pq_account],
];

const Addresses = ({ rows }: { rows: [string, string | null][] }) => (
  <dl className="sheet rows mt-4">
    {rows.map(([name, id]) => (
      <div key={name} className="grid gap-x-8 px-5 py-3 md:grid-cols-[16rem_1fr]">
        <dt>{name}</dt>
        <dd>
          <Out href={explorerLink('contract', id!)}>
            <span className="mono">{id}</span>
          </Out>
        </dd>
      </div>
    ))}
  </dl>
);

export const Contracts = () => (
  <Section id="contracts" title="Contracts on testnet">
    <p className="mt-4 max-w-[64ch] text-lg">
      {ours.same} of the {ours.all} contracts we put on testnet run exactly the code this repository builds.{' '}
      {ours.same < ours.all &&
        'The other is the register. Its next version is built here, and the last paragraph of this part says when it can run. '}
      <code className="mono text-[0.9em]">node scripts/verify-wasm.ts</code> compares them. The tokens, the Reflector
      rates and the Soroswap router belong to others.
    </p>
    <p className="mt-4 max-w-[64ch] text-lg">
      GitHub built the code of {signedBuild.signed} of them from the public repository and{' '}
      <a className="link" href={`https://github.com/${signedBuild.repository}/attestations`}>
        signed the files
      </a>
      . <code className="mono text-[0.9em]">gh attestation verify</code> checks such a file, and{' '}
      <code className="mono text-[0.9em]">node scripts/signed-build.ts</code> fetches each one from the ledger and
      checks it.
    </p>
    <Addresses
      rows={[
        ['Invoice registry', deployment.registry],
        ['USDC (Circle)', deployment.tokens.USDC],
      ]}
    />
    <Fold title={`${OTHERS.length} more contracts`} className="mt-4">
      <Addresses rows={OTHERS} />
    </Fold>
    {vaultSeed && (
      <p className="mt-4 max-w-[64ch] text-ink-2">
        The project put {vaultSeed.usdc} test USDC into the vault so that visitors&rsquo; invoices fit its rules, last
        in <Tx hash={vaultSeed.txs.at(-1)!} />. The depositors&rsquo; keys were not kept.
      </p>
    )}
    {coverSeed && (
      <p className="mt-4 max-w-[64ch] text-ink-2">
        It put {coverSeed.usdc} test USDC into the cover pool so that visitors can insure invoices, last in{' '}
        <Tx hash={coverSeed.txs.at(-1)!} />. Those keys were not kept either.
      </p>
    )}
    <p className="mt-4 text-ink-2">
      Registry Wasm SHA-256: <span className="mono break-all text-ink">{deployment.wasm_hash}</span>
    </p>
    {upgrades.map((u, i) => (
      <p key={u.propose_tx} className="mt-4 max-w-[64ch] text-ink-2">
        {u.execute_tx ? (
          <>
            Version {i + 2} was proposed by two of three keys in <Tx hash={u.propose_tx} />, and{' '}
            <Tx hash={u.execute_tx} /> carried it out after two days in public. The address and the invoices stayed the
            same.
          </>
        ) : (
          <>
            Version {i + 2} was proposed by two of three keys in <Tx hash={u.propose_tx} />. The contract makes every
            change wait two days in public. From {minute(u.ready_at)} anyone can put this one live, and the check at the
            top of this page says which version runs now. The hash of its code:{' '}
            <span className="mono break-all text-ink">{u.wasm_hash}</span>
          </>
        )}
      </p>
    ))}
  </Section>
);
