// The contracts on testnet: addresses, versions, sizes and what a call costs.
import {
  accounts,
  built,
  calls,
  costs,
  coverPool,
  deployment,
  guard,
  hidden,
  localPay,
  noteMarket,
  wasm,
} from './results.ts';
import { type Blocks, contract, latest, minute, n, OPERATIONS, table, tx, upgrades, waits } from './write.ts';

/** Whether the code on the ledger is this repository's build; tokens and oracles are other people's contracts. */
const codeOf = (id: string) => {
  const r = wasm.contracts.find((c: { contract: string }) => c.contract === id);
  return !r
    ? "another party's contract"
    : r.same
      ? `same as \`${r.wasm}\` built here`
      : r.proposed
        ? `the version before \`${r.wasm}\` built here, which waits its two days`
        : `**differs** from \`${r.wasm}\``;
};

/** How the running code came about, and what is waiting to replace it. */
const history = () =>
  upgrades
    .map((u, i) =>
      u.execute_tx
        ? `Version ${i + 2} replaced \`${u.replaces.slice(0, 8)}…\` through the contract's own governance: two of three keys proposed it (${tx(u.propose_tx)}; on testnet this project holds all three), and it was carried out after two days in public (${tx(u.execute_tx)}).\n\n`
        : `The source code here is version ${i + 2}, \`${u.wasm_hash}\`. Two of three keys proposed it (${tx(u.propose_tx)}). The contract makes every change wait two days in public, so version ${i + 1} runs until ${minute(u.ready_at)}.\n\n`,
    )
    .join('');

const mb = (x: number) => `${(x / 1e6).toFixed(1)} MB`;
const callTable = (...contracts: string[]) =>
  table(
    ['Call', 'Instructions', 'Share of the limit', 'Memory', 'Entries read and written'],
    calls.calls
      .filter((c: { call: string }) => contracts.some((name) => c.call.startsWith(`${name}.`)))
      .map(
        (c: {
          call: string;
          instructions: number;
          percent_of_limit: number;
          memory_bytes: number;
          entries_read: number;
          entries_written: number;
        }) => {
          const [, name, when] = /^(\S+(?: to a note)?)(?: \((.+)\))?$/.exec(c.call)!;
          return [
            `\`${name!.replace(' to a note', '')}\`${c.call.includes(' to a note') ? ' to a note' : ''}${when ? `, ${when}` : ''}`,
            n(c.instructions),
            `${c.percent_of_limit}%`,
            mb(c.memory_bytes),
            `${c.entries_read} and ${c.entries_written}`,
          ];
        },
      ),
  ) +
  `\n\nOne transaction may use ${n(calls.limits.instructions)} instructions, ${mb(calls.limits.memory_bytes)} of memory and ${calls.limits.entries} entries.`;
const priceTable = (g: {
  sources: { name: string; usd: number; age_seconds: number }[];
  price: number | null;
  spread_bps: number;
}) =>
  table(
    ['Source', 'Dollars for a euro', 'Age'],
    g.sources.map((o) => [
      o.name,
      o.usd.toFixed(4),
      o.age_seconds < 3600 ? `${o.age_seconds} seconds` : `${Math.round(o.age_seconds / 3600)} hours`,
    ]),
  );

export const contractBlocks: Blocks = {
  contracts: () =>
    table(
      ['Contract', 'Address', 'Code on the ledger'],
      [
        ['Invoice registry', deployment.registry],
        ['USDC (Circle)', deployment.tokens.USDC],
        ['EURC (Circle)', deployment.tokens.EURC],
        ['Exchange rates (Reflector)', deployment.reflector_fx],
        ['Rupee rate (MOCK)', deployment.mock_oracle],
        ['Receivable notes, factory', deployment.notes],
        ['Invoice vault', deployment.vault],
        ['Local-currency payment', localPay.contracts.local_pay],
        ['Agent account (spending limit)', accounts.contracts.agent_account],
        ['Post-quantum account (ML-DSA-44)', accounts.contracts.pq_account],
        ['Payment passport', deployment.passport],
        ['Cover pool', deployment.cover],
        ['Price guard', deployment.price_guard],
        ['Lending app A, its own list only (EXAMPLE)', deployment.lenders.alone[0]],
        ['Lending app B, its own list only (EXAMPLE)', deployment.lenders.alone[1]],
        ['Lending app A, with the register (EXAMPLE)', deployment.lenders.shared[0]],
        ['Lending app B, with the register (EXAMPLE)', deployment.lenders.shared[1]],
      ].map(([name, id]) => [name, contract(id), codeOf(id)]),
    ) +
    `\n\n${wasm.same} of ${wasm.total} contracts this project deployed run exactly the Wasm that \`stellar contract build\` ` +
    `makes from commit \`${wasm.commit.slice(0, 7)}\`: the hashes of the code fetched from the ledger and of the local build are the same ` +
    `(\`node scripts/verify-wasm.ts\`, ${minute(wasm.generated_at)}). CI rebuilds all of them and fails if a hash differs.` +
    `\n\nGitHub signs what CI built. ${built.signed} of ${built.total} contracts on testnet run a file with such a signature (\`node scripts/signed-build.ts\`, ${minute(built.generated_at)}). To check one yourself:` +
    `\n\n\`\`\`bash\nstellar contract fetch --network testnet --id ${deployment.cover} --out-file code.wasm\ngh attestation verify code.wasm --repo ${built.repository}\n\`\`\`` +
    `\n\nRegistry Wasm SHA-256: \`${deployment.wasm_hash}\`\n\n${history()}` +
    `On the Stellar Registry the contract is [\`${deployment.stellar_registry.name}\`](https://testnet.rgstry.xyz/contracts/${deployment.stellar_registry.name}) (${tx(deployment.stellar_registry.name_tx)}) and its code is ` +
    `[\`${deployment.stellar_registry.code}\`](https://testnet.rgstry.xyz/wasms/${deployment.stellar_registry.code}) ${deployment.stellar_registry.version} (${tx(deployment.stellar_registry.publish_tx)}).`,
  main_contracts: () =>
    table(
      ['Contract', 'Address'],
      [
        ['Invoice register', deployment.registry],
        ['Invoice vault', deployment.vault],
        ['Notes, factory', deployment.notes],
        ['Payment passport', deployment.passport],
        ['Cover pool', deployment.cover],
      ].map(([name, id]) => [name, contract(id)]),
    ),
  vault_contracts: () =>
    table(
      ['Contract', 'Address', 'Size'],
      [
        [
          'Notes, factory',
          contract(deployment.notes),
          `${n(calls.wasm_bytes.pledge_notes)} bytes; each note is ${n(calls.wasm_bytes.pledge_note)}`,
        ],
        ['Vault', contract(deployment.vault), `${n(calls.wasm_bytes.pledge_vault)} bytes`],
      ],
    ),
  cover_contracts: () =>
    table(
      ['Contract', 'Address', 'Size'],
      [
        ['Passport', contract(coverPool.contracts.passport), `${n(calls.wasm_bytes.pledge_passport)} bytes`],
        ['Cover pool', contract(coverPool.contracts.cover), `${n(calls.wasm_bytes.pledge_cover)} bytes`],
      ],
    ),
  swap_contracts: () =>
    table(
      ['Contract', 'Address'],
      [
        ['Soroswap router', contract(noteMarket.soroswap.router)],
        ['Soroswap factory', contract(noteMarket.soroswap.factory)],
        ['Note of the traded invoice', contract(noteMarket.contracts.note)],
        ['Note/USDC pair', contract(noteMarket.contracts.pair)],
        ['Local-currency payment (local-pay)', contract(localPay.contracts.local_pay)],
        [`${localPay.local_token.code} (MOCK rupee token)`, contract(localPay.contracts.local_token)],
        [`${localPay.local_token.code}/USDC pair`, contract(localPay.contracts.pair)],
      ],
    ),
  version: () =>
    waits(
      latest,
      `Testnet runs version ${1 + upgrades.length}`,
      `Testnet runs version ${upgrades.length}. The source code here is version ${1 + upgrades.length}.`,
    ),
  private_route: () =>
    latest.execute_tx
      ? '- **It can hide the customer.** A zero-knowledge proof made in the browser takes the place of the invoice, so the buyer and the invoice number stay off the ledger. A hidden and an open copy of one invoice get the same key, so hiding it does not let anyone sell it twice: https://pledge.prashantthakur.dev/hide.'
      : `Waiting for its two days in public, until ${minute(latest.ready_at)}: a zero-knowledge proof made in the browser that hides the buyer and still blocks a second sale. https://pledge.prashantthakur.dev/hide.`,
  size_line: () =>
    `- **Little room for new rules.** Version 3 of the register takes ${n(hidden.register.wasm_bytes)} of the ${n(hidden.register.wasm_limit)} bytes that the network allows for one contract.\n` +
    '  A larger change must move something into a contract of its own, as the price guard and the cover pool are.',
  costs: () =>
    table(
      ['Operation', 'Instructions', 'Share of the limit', 'Fee', 'Transaction'],
      Object.entries<{ instructions: number; percent_of_limit: number; fee_xlm: number; tx: string }>(
        costs.operations,
      ).map(([k, v]) => [
        OPERATIONS[k] ?? k,
        n(v.instructions),
        `${v.percent_of_limit}%`,
        `${v.fee_xlm.toFixed(4)} XLM`,
        tx(v.tx),
      ]),
    ),
  market_calls: () => callTable('notes', 'note', 'register', 'vault'),
  cover_calls: () => callTable('passport', 'cover'),
  price_guard: () =>
    priceTable(guard.real) +
    `\n\nRead on testnet on ${minute(guard.generated_at)}. The sources were ${(guard.real.spread_bps / 100).toFixed(2)}% apart, and the guard answered ${guard.real.price}. ` +
    `A second guard had one more source, a MOCK set by hand to twice the price: it gave ${guard.with_a_lying_feed.price === null ? 'no price' : guard.with_a_lying_feed.price}. ` +
    `Reading the guard took ${n(guard.real.instructions)} instructions. The guard is ${contract(guard.contract)}.\n\n` +
    waits(
      deployment.feed_change,
      'The register on testnet reads the guard for euros',
      'The register on testnet still reads one oracle for euros, and will read the guard.',
    ),
};
