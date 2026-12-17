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
3. [`fx.rs`](../contracts/registry/src/fx.rs). Mainnet should name a second oracle for each currency. Testnet has one.
4. The upgrade path, including [the marks that version 2 added](design-decisions.md).

The [invariants](invariants.md) and the [threat model](threat-model.md) are the starting point for the auditor.

## 4. Privacy

Today the signature check puts the whole QR code on a public ledger: both tax numbers, the invoice number and the amount.
Many companies will not accept that. The way out is a proof that the signature is valid without showing the document, checked
by the contract in place of the document. The invoice's key would stay the same, so old and new records would still exclude
each other. We have not built this.

## 5. What it costs to run

Measured on testnet, at testnet prices:

<!-- numbers:costs -->
| Operation | Instructions | Share of the limit | Fee | Transaction |
| --- | --- | --- | --- | --- |
| Register a government-signed invoice | 34,581,086 | 8.65% | 0.0370 XLM | [984c735f](https://stellar.expert/explorer/testnet/tx/984c735feaa1cef29dad87762f911808c2aeaf14cc65ccdff24e4f6420d61d48) |
| Register a Brazilian NF-e | 1,029,634 | 0.26% | 0.0357 XLM | [9d76304c](https://stellar.expert/explorer/testnet/tx/9d76304cbee0be24b69ffde598ccab27eb30406596b0077fe4e0e39fa3dc7d92) |
| Buyer confirms a debt | 942,147 | 0.24% | 0.0356 XLM | [0ea8c689](https://stellar.expert/explorer/testnet/tx/0ea8c6896620c904e5865b063d5f0e9ae586cfa194ac1b57b350a958558828f2) |
| Offer an invoice | 947,907 | 0.24% | 0.0137 XLM | [c98cdf70](https://stellar.expert/explorer/testnet/tx/c98cdf70ee8d272ded85c68ac39dfefaa7ac3cb6b7a5c2a962059165dbbbfde7) |
| Finance an invoice and pay the advance | 2,185,672 | 0.55% | 0.0049 XLM | [2a958b84](https://stellar.expert/explorer/testnet/tx/2a958b846210021109d26063bc274eaf4ae938cc08839e8a64c46fe992dfabf8) |
| Pay part of an invoice | 1,094,450 | 0.27% | 0.0011 XLM | [8237d8f7](https://stellar.expert/explorer/testnet/tx/8237d8f78576849d0e941facce7b54d8fc48693b56a550ad5045f97b88284a79) |
| Pay the rest | 1,146,399 | 0.29% | 0.0013 XLM | [61a19ef8](https://stellar.expert/explorer/testnet/tx/61a19ef80e80e08975be5dc258f36cfc8de40f8ed8955257933ba9d7bd1e2b5a) |
| Pay 120 days of storage | 815,759 | 0.2% | 0.6219 XLM | [80acd396](https://stellar.expert/explorer/testnet/tx/80acd3968eeb3ece7a0f699405bfffcd8e0ccbf30004199dc3c5cb148e825126) |
<!-- /numbers -->

The largest item is storage. A record that outlives its rent is archived, not lost. The next call that needs it pays to
bring it back, and until then nobody can finance the invoice again.

## 6. The law

A record here shows who claimed an invoice first. Whether a court accepts it as notice of the assignment differs from
country to country, and has to be settled in the agreement between the lenders who use it.
