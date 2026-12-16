# PLEDGE

**One invoice, one financier.** A shared invoice registry on Stellar that every financier checks before advancing
money, so the same invoice cannot be sold twice.

Work in progress on testnet. What exists today: the registry contract, its TypeScript SDK, and scripts that deploy
and exercise both.

## What it does

- Checks the government's RSA signature on an Indian e-invoice QR code inside a Soroban contract.
- Locks the invoice and pays the advance in one transaction.
- Sends the buyer's payment to whoever owns the invoice.
- Lets another financing contract make the same check with one call.

## One invoice, offered three times

Every row is a testnet transaction. The invoice is synthetic and signed with a TEST key.

| Step | Result | Transaction |
|---|---|---|
| Register the invoice with one changed character | `BadGovSignature` | [3855da77](https://stellar.expert/explorer/testnet/tx/3855da77c06f1d87304d6bec6299d117e521c5c4d98287b730447980cccce105) |
| Register the original invoice | `REGISTERED` | [79e637f0](https://stellar.expert/explorer/testnet/tx/79e637f0d72623f0227571d3af06dfad35feb264c24ee2da67a6aef33d452525) |
| Factor A asks for 15.83 USDC on an inflated amount | `AmountExceedsSigned` | [750ef0cc](https://stellar.expert/explorer/testnet/tx/750ef0cc4ee746a0301ecceac0f501e2137124737b4480622fe8163a9b1638dc) |
| Factor A locks the invoice and pays 7.97 USDC in one transaction | `PLEDGED` | [f9ef3758](https://stellar.expert/explorer/testnet/tx/f9ef37587e1ed8b879202a9ad807a044750aa916d33c39d9d814d62d56348ef3) |
| Factor B tries to finance the same invoice | `AlreadyPledged` | [c2f0aa93](https://stellar.expert/explorer/testnet/tx/c2f0aa93854f0916755206977be033e7a8e59eaef43969969799cdecf4cbe586) |
| The buyer pays 9.96 USDC, which goes to Factor A | `PAID` | [701c5844](https://stellar.expert/explorer/testnet/tx/701c5844cf9ce4c0c296e7547cfc46b707a4cb6b813e286291b64bc66fdff317) |

Registry contract: [`CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ`](https://stellar.expert/explorer/testnet/contract/CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ)

## Build and test

```bash
cargo test --workspace     # contract tests
stellar contract build     # needs stellar-cli 30 or later
pnpm install && pnpm typecheck && pnpm test
```

## Documentation

[Invariants](docs/invariants.md) · [Design decisions](docs/design-decisions.md) · [Discovery](docs/discovery.md) ·
[Progress](docs/progress.md)

## License

MIT
