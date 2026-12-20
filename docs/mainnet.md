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

Today the signature check puts the whole QR code on a public ledger: both tax numbers, the invoice number, the date and the
amount. Many companies will not accept that, so a real register needs a way to present an invoice without publishing it.
Whatever replaces the document has to keep two things:

- **The same key.** An Indian invoice's key is the SHA-256 of `IN:` and its IRN ([how keys are made](integrate.md#finding-the-key)).
  If a private presentation produces the same key, old and new records still exclude each other, and `lock` does not change.
- **What `lock` needs.** The advance cap needs the amount and the date. They can stay public at first, or be proven against
  the advance later.

### Step 1: an attestation, with no new cryptography

A small set of verifiers, named by the register's governance like the stewards, checks the QR code off the ledger and signs
a statement: this key, this amount, this date, level 3. The contract checks the verifier's signature, which Soroban does
natively, in place of the government's. The QR code never reaches the ledger.

The cost is trust: a financier now relies on the verifier as well as the government key. Two verifiers out of three, as
with upgrades, limit that. This could ship first.

### Step 2: a zero-knowledge proof

The seller proves, without showing the QR code:

1. The JWS carries a valid RS256 signature under the government's published key.
2. Its IRN gives this key.
3. Its amount and date are the public ones, or the advance is within the amount.

Since protocol 25 the network has host functions for BN254 pairings (CAP-74) and Poseidon hashes (CAP-75). A
contract can therefore check a Groth16 or UltraHonk proof itself, and verifiers for both already run on testnet. The
register would check the proof in `register` in place of the RSA signature. Everything after that stays as it is.

The hard part is the prover. One RSA-2048 check and the SHA-256 of a roughly 1 KB JWS make a large circuit, and reading
fields from the JSON payload inside it adds more. We have not built or measured this. Until it is measured, it is a
design, not a claim.

### Brazil

An NF-e access key contains the issuer's CNPJ, so the key itself names the seller. The same proof, with a Poseidon
commitment to the access key as the record's key, would hide it. Records made before and after would then no longer
exclude each other, so a register would have to choose one form from the start.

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

## 6. The law

A record here shows who claimed an invoice first. Whether a court accepts it as notice of the assignment differs from
country to country, and has to be settled in the agreement between the lenders who use it.
