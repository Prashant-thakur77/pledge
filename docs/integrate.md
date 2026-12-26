# Use the register from your own product

A financing contract, a marketplace or a program can check an invoice here before money moves. Nobody needs
permission, and reading is free.

Registry on testnet: `CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ`

## Ask it now

From a terminal, with nothing to install, no key and no account:

```sh
npx https://pledge.prashantthakur.dev/pledge-sdk.tgz key:214ed47eaa300cb01f0232ae37516563c3be976d8393bbb7de305c2bbd88f24e
```

It also takes the text of a signed QR code, an IRN or a Brazilian access key, and a list of them on standard input. It checks the
signature on your machine, sends the register only a hash, and ends with an error if an invoice is taken or was signed with a TEST key.
The invoice above is a TEST one: add `--allow-test` while you try things out.

From your own code, one package is enough. This is the whole program:

<!-- numbers:guide_js -->
```js
// Asks the register on testnet who holds an invoice. Needs one package, no key and no account:
//   npm install @stellar/stellar-sdk
//   node ask.mjs [key]
import { contract } from '@stellar/stellar-sdk';

const register = await contract.Client.from({
  contractId: 'CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ',
  rpcUrl: 'https://soroban-testnet.stellar.org',
  networkPassphrase: 'Test SDF Network ; September 2015',
});

// The key of an Indian e-invoice is the SHA-256 of 'IN:' and its IRN in lower case.
const key = Buffer.from(process.argv[2] ?? '214ed47eaa300cb01f0232ae37516563c3be976d8393bbb7de305c2bbd88f24e', 'hex');
const { result: record } = await register.record({ key });

const STATUS = ['free', 'financed', 'partly paid', 'paid', 'disputed', 'released', 'cancelled'];
console.log(record ? `${STATUS[record.status]}, owner: ${record.owner ?? 'nobody'}` : 'not in the register');
```
<!-- /numbers -->

It is [`examples/ask.mjs`](../examples/ask.mjs). `contract.Client.from` reads the names and types of all the register's functions
from the ledger, so nothing else is needed to call them.

## From a Soroban contract

Declare the functions you call. Your contract does not need our code. This one buys invoices with its own money, receives what the
buyers pay, and is complete once you put `#![no_std]` on top:

<!-- numbers:guide_rust -->
```rust
use soroban_sdk::{
    contract, contractclient, contractimpl, symbol_short, token::TokenClient, Address, BytesN, Env,
    Map, Symbol, TryFromVal, Val,
};

/// The two functions of the register that you call.
#[contractclient(name = "RegisterClient")]
pub trait Register {
    fn record(env: Env, key: BytesN<32>) -> Option<Map<Symbol, Val>>;
    fn lock(
        env: Env,
        caller: Address,
        key: BytesN<32>,
        owner: Address,
        advance: i128,
        token: Address,
        min_level: u32,
    ) -> Map<Symbol, Val>;
}

#[contract]
pub struct Financier;

#[contractimpl]
impl Financier {
    /// `manager` decides what to buy. The register is fixed here, because
    /// whoever could choose it could also invent the answer. `test_ok` lets
    /// invoices signed with a TEST key pass: never true with real money.
    pub fn __constructor(env: Env, manager: Address, register: Address, test_ok: bool) {
        let store = env.storage().instance();
        store.set(&symbol_short!("manager"), &manager);
        store.set(&symbol_short!("register"), &register);
        store.set(&symbol_short!("test_ok"), &test_ok);
    }

    /// Buys an invoice that the seller has offered to this contract.
    pub fn buy(env: Env, key: BytesN<32>, advance: i128, token: Address) {
        only_the_manager(&env);
        let store = env.storage().instance();
        let register: Address = store.get(&symbol_short!("register")).unwrap();
        let register = RegisterClient::new(&env, &register);
        let me = env.current_contract_address();

        // Stops the whole transaction if the invoice is taken, unknown,
        // disputed, or not signed (3).
        register.lock(&me, &key, &me, &advance, &token, &3);

        // On testnet a TEST key signs in place of the government.
        let record = register.record(&key).unwrap();
        let test = record.get(symbol_short!("test_key")).unwrap();
        let test_ok: bool = store.get(&symbol_short!("test_ok")).unwrap();
        assert!(test_ok || !bool::try_from_val(&env, &test).unwrap());

        // Pay the seller in the record, never an address that a caller gives you.
        let seller = record.get(symbol_short!("seller")).unwrap();
        let seller = Address::try_from_val(&env, &seller).unwrap();
        TokenClient::new(&env, &token).transfer(&me, &seller, &advance);
    }

    /// Takes money out. What a buyer pays through the register arrives here.
    pub fn withdraw(env: Env, to: Address, amount: i128, token: Address) {
        only_the_manager(&env);
        let me = env.current_contract_address();
        TokenClient::new(&env, &token).transfer(&me, &to, &amount);
    }
}

fn only_the_manager(env: &Env) {
    let manager = env.storage().instance().get(&symbol_short!("manager"));
    let manager: Address = manager.unwrap();
    manager.require_auth();
}
```
<!-- /numbers -->

It is [`examples/financier.rs`](../examples/financier.rs), and [a test](../contracts/registry/tests/guide.rs) runs it as printed
here. `lock` stops the whole transaction if the invoice is taken, unknown, disputed or weaker than `min_level`, or if the
advance is above the limit. Nothing that you did before it in the same transaction remains.

To try your contract on testnet: deploy it with the register's address above, register an invoice on the
[seller desk](https://pledge.prashantthakur.dev/seller), and offer it there to your contract's address.

Eight things to get right:

1. **The seller must name your contract.** The seller calls `ask` with `financier` set to your contract's address.
   Without that, anyone could mark someone else's invoice as financed. The seller trusts you with it: the register does not check
   that you paid. So pay in the same transaction, and publish your code.
2. **Pay the seller in the record.** Read `record(key).seller`. Do not pay an address that a caller gives you.
3. **`owner` receives the buyer's payment.** Set it to your contract for a pool, or to the person who funds the loan.
4. **If the buyer pays you some other way, call `release`.** The owner closes the invoice with it. It cannot be
   financed again afterwards.
5. **Refuse TEST invoices with real money.** `record(key).test_key` is true when the signature came from a demonstration key.
   Only testnet has such keys. Its amount means nothing.
6. **Decide what to do about a buyer you cannot look up.** A `buyer_ref` that starts with eight zero bytes names nobody: the
   buyer is abroad, or the seller [hid it](privacy.md). Such a buyer cannot dispute in the register and has no payment record.
   Ask the seller who it is, or treat all of them as one buyer in your limits. In the SDK: `namesBuyer(ref)`.
7. **Do not nest an approval that depends on the time or the rate.** If the seller signs your function and your contract calls `ask`
   for the seller, that one signature covers the inner call word for word. An `expires` of "now" or an advance worked out from the
   exchange rate will be different by the time the transaction runs, and the network refuses it. Take a `min_advance` from the
   seller and use the due date. A simulation does not show this mistake, and neither does a test that mocks every approval.
8. **`paid` is what everybody received on the invoice, not what you received.** If your contract took the invoice with `lock`, it is
   the first owner and both are the same. If somebody handed it to you with `transfer_pledge`, note `paid` at that moment and count from
   there. Our own example got this wrong at first: an app without the register could be handed an invoice whose earlier owner had paid
   itself, and it then paid the seller a rest that it had never received.

### A lending app, with the call and without it

[`contracts/example-lender`](../contracts/example-lender/src/lib.rs) is a larger EXAMPLE, written for this project: it buys
invoices, charges a fee by the day, gives the seller the rest when the buyer pays, and lets the seller buy an invoice back. One
setting decides whether it also takes the invoice in the register before it pays. All copies read from the register that the
signature is genuine. On testnet two run without the setting and two with it:

<!-- numbers:lenders -->
| Step | Result | Transaction |
| --- | --- | --- |
| App A finds a genuine invoice that is not on its list, and pays 3.66 USDC | `PAID` | [87d3584d](https://stellar.expert/explorer/testnet/tx/87d3584d765f88939a1feb00df4f55dd1115e6baf90c7b6e41cb74222611b856) |
| App B finds the same, and pays 3.66 USDC for the same invoice | `PAID AGAIN` | [5d9a291e](https://stellar.expert/explorer/testnet/tx/5d9a291e98471023edff9006b0febb5f648b434068e90acd3c4cc0b20b6b2482) |
| App A takes the invoice in the register and pays 3.66 USDC | `PAID` | [10408b26](https://stellar.expert/explorer/testnet/tx/10408b266384526b9e7587a8257ae54e4c2930dc833b6f0cfbe061c4ee5721c4) |
| App B asks for the same invoice, and its payment is undone | `AlreadyPledged` | [4d5bb360](https://stellar.expert/explorer/testnet/tx/4d5bb3607fb20f173381b1cad8edbc580ef3cfd75f1b68b253b3f3bfeb8510eb) |
| App A buys another invoice and pays 3.66 USDC | `PAID` | [101d33ed](https://stellar.expert/explorer/testnet/tx/101d33edecacce44b052e993aa4d01a38d778d8d28e2bdbb23da3a76232ba400) |
| The buyer pays 4.58 USDC: 0.91 to the seller, the advance and the fee for one day to app A | `SETTLED` | [3d0d28f0](https://stellar.expert/explorer/testnet/tx/3d0d28f086ff02ccc8ef7896daf481a24170c4846148a54e3af9adb9f1a4c24d) |
| App A buys a third invoice and pays 3.66 USDC | `PAID` | [664379a1](https://stellar.expert/explorer/testnet/tx/664379a11792fa8146f4d0cdfe3754b3e7c92c3bf5c954912a64231feee7e6b9) |
| The seller returns the advance with the fee for one day and holds the invoice again | `BOUGHT BACK` | [b3792939](https://stellar.expert/explorer/testnet/tx/b37929397d0d311465a9094895e3b90bf886447be52b54f162372cb40bbd2204) |
<!-- /numbers -->

You can [sell an invoice to all four](https://pledge.prashantthakur.dev/twice). Its tests are in
[`example_lender.rs`](../contracts/registry/tests/example_lender.rs), and `node eval/two_lenders.ts testnet` repeats the run.

### Which level to ask for

| You finance | Ask for | Because |
|---|---|---|
| Indian invoices | 3 | The signature covers the amount and both parties. Weaker copies of the same sale cannot reach you |
| Brazilian invoices | 2, and the buyer's confirmation | The number is checked. The amount and the buyer are the seller's word |
| Anything else | 1, and check that `record(key).level` is exactly 1 | The buyer signed for the debt. A level 2 record passes as well, and there the amount and the buyer are the seller's word |

## With the client library

`@pledge/sdk` also reads the documents, makes the keys and explains the errors. It is not on npm, so the site serves it, built from
[`packages/sdk`](../packages/sdk):

```sh
npm install https://pledge.prashantthakur.dev/pledge-sdk.tgz
```

```ts
import { TESTNET, connect, parseIndiaQr, checkFree } from '@pledge/sdk';

const registry = connect(TESTNET);
const { key } = parseIndiaQr(qrText);
if (await checkFree(registry, key)) { /* nobody has financed it */ }
```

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
| Indian e-invoice | SHA-256 of the text `IN:` followed by the IRN in lower case. Do not ask a server about the bare IRN: it looks like a key and is not one |
| Brazilian NF-e | SHA-256 of the text `BR:` followed by the 44 digits of the access key |
| Debt confirmed by the buyer | Returned by `ack` |
