# Use the register from your own product

A financing contract, a marketplace or a program can check an invoice here before money moves. Nobody needs
permission, and reading is free.

Registry on testnet: `CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ`

## From a Soroban contract

Declare the functions you call. Your contract does not need our code.

```rust
#[contractclient(name = "RegisterClient")]
pub trait Register {
    fn lock(env: Env, caller: Address, key: BytesN<32>, owner: Address, advance: i128,
            token: Address, min_level: u32) -> Map<Symbol, Val>;
    fn record(env: Env, key: BytesN<32>) -> Option<Map<Symbol, Val>>;
}
```

Take the invoice before you pay:

```rust
register.lock(&me, &key, &owner, &advance, &token, &3);   // 3: signed by a government
// ... then transfer the advance to the seller
```

`lock` stops the whole transaction if the invoice is taken, unknown, disputed or weaker than `min_level`, or if the
advance is above the limit. Nothing that you did before it in the same transaction remains.

Six things to get right:

1. **The seller must name your contract.** The seller calls `ask` with `financier` set to your contract's address.
   Without that, anyone could mark someone else's invoice as financed.
2. **Pay the seller in the record.** Read `record(key).seller`. Do not pay an address that a caller gives you.
3. **`owner` receives the buyer's payment.** Set it to your contract for a pool, or to the person who funds the loan.
4. **If the buyer pays you some other way, call `release`.** The owner closes the invoice with it. It cannot be
   financed again afterwards.
5. **Refuse TEST invoices with real money.** `record(key).test_key` is true when the signature came from a demonstration key.
   Only testnet has such keys. Its amount means nothing.
6. **Decide what to do about a buyer you cannot look up.** A `buyer_ref` that starts with eight zero bytes names nobody: the
   buyer is abroad, or the seller [hid it](privacy.md). Such a buyer cannot dispute in the register and has no payment record.
   Ask the seller who it is, or treat all of them as one buyer in your limits. In the SDK: `namesBuyer(ref)`.

[`contracts/example-pool`](../contracts/example-pool/src/lib.rs) is a complete contract that does this. It was written
for this project as an EXAMPLE. Its tests are in [`example_pool.rs`](../contracts/registry/tests/example_pool.rs), and
`node eval/pool_check.ts testnet` runs it on testnet.

### Which level to ask for

| You finance | Ask for | Because |
|---|---|---|
| Indian invoices | 3 | The signature covers the amount and both parties. Weaker copies of the same sale cannot reach you |
| Brazilian invoices | 2, and the buyer's confirmation | The number is checked. The amount and the buyer are the seller's word |
| Anything else | 1 | The buyer signed for the debt |

## From JavaScript

```ts
import { connect, parseIndiaQr, checkFree } from '@pledge/sdk';

const registry = connect({ contractId, rpcUrl, networkPassphrase });
const { key } = parseIndiaQr(qrText);
if (await checkFree(registry, key)) { /* nobody has financed it */ }
```

`@pledge/sdk` is in [`packages/sdk`](../packages/sdk). It is not on npm.

## Over HTTP

| Request | Answer | Price |
|---|---|---|
| `GET /api/check/{key}` | `free`, `taken`, `disputed`, `closed`, or `not_registered` if nobody has registered it | Nothing, with a rate limit |
| `GET /v1/check/{key}` | Status, proof level, size and seller exposure as ranges | 0.001 USDC over x402 |

The paid check answers `402` with its price. Any x402 client can pay it on `stellar:testnet`, and the network fee is
sponsored. `pnpm agent` is a working client with a spending limit.

## Finding the key

| Document | Key |
|---|---|
| Indian e-invoice | SHA-256 of the text `IN:` followed by the IRN in lower case |
| Brazilian NF-e | SHA-256 of the text `BR:` followed by the 44 digits of the access key |
| Debt confirmed by the buyer | Returned by `ack` |
