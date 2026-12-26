# For coding agents and new contributors

PLEDGE is a shared invoice register on Stellar testnet. `contracts/registry` is the product. Everything else reads it or
calls it.

| Folder | Content |
|---|---|
| `contracts/crypto` | RS256, JWS and strict JSON, without allocation |
| `contracts/registry` | The register. `src/lib.rs` is the interface, `src/adapters` has one file per kind of proof |
| `contracts/example-lender` | EXAMPLE of a lending app. The same code runs with the register and without it |
| `contracts/kit` | What the contracts built on the register share: shares, token rules and calls to the register |
| `contracts/rs256-bench` | A contract that only measures what one signature check costs |
| `examples` | The two programs that the integration guide prints. A test runs the contract |
| `contracts/mock-oracle` | MOCK exchange rate for the rupee |
| `contracts/vault`, `note`, `notes` | People fund invoices together, or split one into tokens |
| `contracts/passport`, `cover` | Each buyer's payment record, and a pool that insures invoices by it |
| `contracts/price-guard`, `local-pay` | One price from several oracles; paying an invoice in local money |
| `contracts/agent-account`, `pq-account` | Accounts with a spending limit and with a post-quantum key |
| `circuits/private-invoice` | The zero-knowledge circuit behind a private registration |
| `packages/prover` | Makes that proof in a browser or in Node |
| `packages/sdk` | Typed client, document parsers, error names |
| `packages/wallet` | Passkey, key and browser wallets behind one `send` |
| `services/api` | Index, free and paid checks, fee relay. `worker.ts` runs on Cloudflare, `node.ts` on one machine |
| `apps/web` | The site, exported as static files |
| `agents/underwriter` | A program that pays for checks and decides by fixed rules |
| `eval` | Measurements. Each script writes one file in `eval/results` |
| `scripts` | Deployment, upgrades, `pnpm verify` and `pnpm demo`; `scripts/lib` is what they and `eval` share |
| `deployments` | Addresses and transactions of the contracts on testnet |
| `fixtures` | Test documents that the contract tests and the packages both read |
| `fuzz` | Random input for the parsers and for whole sequences of calls, with `cargo fuzz` |

## Commands

```bash
pnpm install
pnpm start                        # the site on http://localhost:3000, against testnet
pnpm verify                       # compares testnet with what the documents say
pnpm demo                         # everything on a network of your own, needs Docker
pnpm lint && pnpm typecheck && pnpm test   # packages and services; `pnpm format` formats
cargo test --workspace            # contracts
cargo clippy --workspace --all-targets -- -D warnings
pnpm test:e2e                     # browser journey, starts the demo if it is not running
pnpm readme:numbers               # rewrite the numbers in the documents
```

## Rules

- No number is typed by hand. A script in `eval` measures it, writes `eval/results`, and `pnpm readme:numbers` copies it.
  CI runs the same command with `--check`.
- Anything simulated says MOCK, TEST or EXAMPLE in the code, on the site and in the README.
- Testnet only. Keys live in `.local/` and `.env`, which git ignores.
- Real tax numbers never enter the repository, a log or the chain.
- A change to the contract's interface needs `pnpm generate`, which rewrites the typed client and the shared fixtures.
- [Invariants](docs/invariants.md) says what must stay true, and [design decisions](docs/design-decisions.md) why things are
  the way they are.

## Use the live register without this repository

- `GET https://pledge.prashantthakur.dev/api/check/{key}`: is this invoice `free`, `taken`, `disputed`, `closed` or `not_registered`?
- `GET https://pledge.prashantthakur.dev/v1/check/{key}`: proof level, size and exposure, for 0.001 USDC over x402.
- [Integration guide](docs/integrate.md) for contracts and JavaScript.
