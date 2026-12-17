# For coding agents and new contributors

PLEDGE is a shared invoice register on Stellar testnet. `contracts/registry` is the product. Everything else reads it or
calls it.

| Folder | Content |
|---|---|
| `contracts/crypto` | RS256, JWS and strict JSON, without allocation |
| `contracts/registry` | The register. `src/lib.rs` is the interface, `src/adapters` has one file per kind of proof |
| `contracts/example-pool` | EXAMPLE of a financing contract that calls the register |
| `contracts/mock-oracle` | MOCK exchange rate for the rupee |
| `packages/sdk` | Typed client, document parsers, error names |
| `packages/wallet` | Passkey, key and browser wallets behind one `send` |
| `services/api` | Index, free and paid checks, fee relay. `worker.ts` runs on Cloudflare, `node.ts` on one machine |
| `apps/web` | The site, exported as static files |
| `agents/underwriter` | A program that pays for checks and decides by fixed rules |
| `eval` | Measurements. Each script writes one file in `eval/results` |

## Commands

```bash
pnpm install
pnpm demo                         # everything on http://localhost:3000, needs Docker
pnpm typecheck && pnpm test       # packages and services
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

- `GET https://pledge.prashantthakur.dev/api/check/{key}`: is this invoice free?
- `GET https://pledge.prashantthakur.dev/v1/check/{key}`: proof level, size and exposure, for 0.001 USDC over x402.
- [Integration guide](docs/integrate.md) for contracts and JavaScript.
