# Before real money

PLEDGE runs on testnet. This is the list of what has to be true before a lender relies on it, in the order in which we would
do it. Nothing here is done yet unless it says so.

## 1. People instead of demo keys

| Role | Testnet | Mainnet |
|---|---|---|
| Steward | Three keys, all ours | Five institutions that compete with each other, three of which must sign. No key is stored online |
| Binder | MOCK. Approves numbers that cannot exist | A provider that checks company registers. The company proves control of its tax login, and both sign `bind` |
| Arbiter | One key, ours | An arbitration body named in the lenders' agreement |
| TEST invoice key | Active, and marks every record | Never added |

The contract already separates these roles, and none of them can move money or change an invoice's owner or amount. New
code still needs only the steward and two days of waiting, so the choice of stewards matters more than anything else here.

**Key ceremony.** Each steward makes a key on its own hardware wallet and publishes the address. The deployment is a single
transaction that anyone can rebuild from the tagged source. Stewards compare the Wasm hash with their own build before they
sign.

## 2. Government keys

India's portal has changed its signing keys before, and the contract keeps each key with the period in which it was used.
Someone has to watch for new ones: a new key takes two days to add, and invoices signed with it are refused until then.
Revoking a leaked key takes effect at once.

## 3. Audit

An outside audit should start with these, because an error in them would let someone finance an invoice twice or take one
for nothing:

1. [`rs256.rs`](../contracts/crypto/src/rs256.rs), our own RSA check, and [`jws.rs`](../contracts/crypto/src/jws.rs) with
   [`json_min.rs`](../contracts/crypto/src/json_min.rs), which must not read one document in two ways.
2. `take` and `lock` in [`lib.rs`](../contracts/registry/src/lib.rs), the only places where an invoice gets an owner.
3. [`fx.rs`](../contracts/registry/src/fx.rs) and the [price guard](extras.md#price-guard), which asks several oracles for each euro
   price. Mainnet needs one for every currency.
4. [`circuits/private-invoice`](../circuits/private-invoice/src/main.nr) and the proof verifier in the register.
5. The upgrade path, including [the marks that version 2 added](design-decisions.md).

The [invariants](invariants.md) and the [threat model](threat-model.md) are the starting point for the auditor.

## 4. Privacy

Checking a QR code on-chain publishes both tax numbers, the invoice number, the date and the amount. Many companies will not
accept that. Version 3 of the register also takes a zero-knowledge proof that hides the buyer and the invoice number, and
makes the same key, so the two kinds of record exclude each other. It is built and measured:
[Registering an invoice without showing it](privacy.md).

Still open for a real register:

- An audit of the circuit and of the verifier.
- **The amount.** It stays public, because the cap on advances needs it. The advance could be proven to be within the cap
  instead.
- **A way for a hidden buyer to dispute.** The binder could link the hidden reference to the buyer's account, with the
  buyer's consent.
- **Brazil.** An NF-e access key contains the seller's CNPJ. A register would have to choose a hidden form of the key from the
  start, because records made before and after such a change would not exclude each other.

## 5. What it costs to run

Measured on testnet, at testnet prices:

<!-- numbers:costs -->
| Operation | Instructions | Share of the limit | Fee | Transaction |
| --- | --- | --- | --- | --- |
| Register a government-signed invoice | 34,592,096 | 8.65% | 0.0591 XLM | [5b1f3eca](https://stellar.expert/explorer/testnet/tx/5b1f3eca2d09ee8325edb965db05fa71444d912715cf4edd2e148701a01fe7e2) |
| Register a Brazilian NF-e | 1,045,276 | 0.26% | 0.0578 XLM | [b757907b](https://stellar.expert/explorer/testnet/tx/b757907baf8c32d2b85da98ff63ab1c5f594c53bdf309aab77c7f6a8cca7d9cf) |
| Buyer confirms a debt | 948,552 | 0.24% | 0.0578 XLM | [c47de064](https://stellar.expert/explorer/testnet/tx/c47de06482fd06b335b99df102253ef0d2b71b6fa7d2db6bdf6eabcb1c66b828) |
| Offer an invoice | 958,417 | 0.24% | 0.0219 XLM | [b1ef7d9d](https://stellar.expert/explorer/testnet/tx/b1ef7d9d4cd1847ef19e4f6a59396da471eb36aa7d11e45f80090a8f98c67a5e) |
| Finance an invoice and pay the advance | 2,200,508 | 0.55% | 0.0071 XLM | [db324fbe](https://stellar.expert/explorer/testnet/tx/db324fbef2230f4bd57bf91a3aa6975fcb075c2a0cdf4404041f56b68f8938cc) |
| Pay part of an invoice | 1,100,855 | 0.28% | 0.0011 XLM | [f985c598](https://stellar.expert/explorer/testnet/tx/f985c598ca1a0e1f49769ab5b317fb136bef59ac77238f239523135f16c91df7) |
| Pay the rest | 1,154,016 | 0.29% | 0.0013 XLM | [a44ee843](https://stellar.expert/explorer/testnet/tx/a44ee8431dbd0ea2f818e941a3ffe718fff2c2348d2e21c6271af5490faf7c8e) |
| Pay 120 days of storage | 822,164 | 0.21% | 1.0149 XLM | [4c89ccbd](https://stellar.expert/explorer/testnet/tx/4c89ccbd7e5bb43acd2146bedec329c78f2f59eedf59210e118ecbf55f0db0a3) |
<!-- /numbers -->

The largest item is storage. A record that outlives its rent is archived, not lost. The next call that needs it pays to
bring it back, and until then nobody can finance the invoice again.

The contracts and the government keys are stored the same way. [`scripts/rent.ts`](../scripts/rent.ts) lists for how many days
each of them stays live, and with `--pay` it pays the rent of those that run out soon. Anyone may do that.

## 6. The law

A record here shows who claimed an invoice first. Whether a court accepts it as notice of the assignment differs from
country to country, and has to be settled in the agreement between the lenders who use it. For any invoice you hold, the site
drafts [a letter to the buyer](https://pledge.prashantthakur.dev/notice) that names the new holder and says where to check it. A lawyer
in the buyer's country has to approve such a letter before anybody relies on it.
