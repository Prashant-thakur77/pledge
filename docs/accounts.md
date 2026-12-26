# Two contract accounts

A contract account is a Stellar address whose rules are code. When it must approve a call, the network runs its
`__check_auth` function. This project has two:

| Account | Signer | What it is for |
|---|---|---|
| [`agent-account`](../contracts/agent-account/src/lib.rs) | Two ed25519 keys: a hot agent key and a cold owner key | A program that pays for things on its own, with a hard daily limit |
| [`pq-account`](../contracts/pq-account/src/lib.rs) | One ML-DSA-44 key (FIPS 204) | Approvals that stay safe if ed25519 can one day be forged |

Both run on testnet: the agent account at
[`CDD3XJJG…NRRM`](https://stellar.expert/explorer/testnet/contract/CDD3XJJG7ZPKEF54KKWO7FJAHPOLJ626MDS5ECRVEVX3CDAOBK6QNRRM)
and the post-quantum account at
[`CBOIWBM6…VCKG`](https://stellar.expert/explorer/testnet/contract/CBOIWBM66WDVLKZGRSCZWHPRQEVFHHT5KUWWZWDFCJXGIWXH5XYJVCKG).
Every step of the testnet run, with its transaction, is in
[`eval/results/accounts_testnet.json`](../eval/results/accounts_testnet.json); repeat it with
`node eval/accounts_check.ts testnet`. Costs measured in the test host are in
[`eval/results/accounts.json`](../eval/results/accounts.json).

## The agent account

A program such as the [underwriter](../agents/underwriter) pays for checks without a person. If its key leaks, the
thief can spend everything. The agent account limits that loss in the contract itself.

### Rules

- The account has an owner key and an agent key. They must differ.
- A signature by the owner key approves any call.
- A signature by the agent key alone approves only calls of the form `transfer(this account, payee, amount)`.
- The token must be in the policy, the payee must be in the policy, and the amount must be above zero.
- The agent key's payments in one token may not pass that token's daily limit.
- A day is a UTC calendar day: ledger time divided by 86,400 seconds. Spending starts again at 00:00 UTC.
- Every payment in one approval counts. Two payments of just over half the limit are refused together.
- Two approvals in one transaction also count together. The second one is refused, and the whole transaction with it.
- Anything else signed by the agent key alone is refused: `approve`, `transfer_from`, `burn`, `set_admin`, an upgrade,
  a change to the account, and creating a contract.
- A payee given as a muxed address counts as its base account.
- Only the owner key can change the policy (`set_policy`) or replace the agent key (`set_agent`).
- Spending so far today still counts after a policy change.
- Views: `policy()`, `spent_today(token)`, `remaining(token)`, `owner()`, `agent()`.

The signature is a list of `{public_key, signature}` pairs. That is the shape Stellar tools already make for an
ordinary account, so a standard signer can sign for it.

### What it does not protect against

- A leaked agent key can still spend the full daily limit, every day, to any allowed payee. The limit bounds the loss.
  It does not judge whether a payment was worth making.
- Around midnight UTC the agent key can spend up to two daily limits within a few seconds.
- A payee in the policy can be dishonest. The account only checks that it is on the list.
- Tokens in the policy are trusted. The account checks the call, not what the token's code does with it.
- A leaked owner key gives full control.
- If the owner key grants an allowance with `approve`, the spender's `transfer_from` does not pass through the
  account's check, so it is not limited.
- Network fees are paid by whoever submits the transaction. They are not counted.
- The account's data lives about 30 days after its last use. After that the next transaction that uses it also pays to bring it back.
  Nothing is lost.

### Can it pay the paid check over x402?

Yes. On testnet the account bought one paid check from the live API: the answer came back with HTTP 200, the payer
recorded by the facilitator is the account's `C…` address, and the agent key's spending for the day rose by the price.
The facilitator paid the network fee in a fee bump. The payer needed a new signer; the API and the facilitator needed
no change.

- An x402 payment on Stellar is one `transfer(from, payTo, amount)` on USDC. `from` approves it with an authorisation
  entry. Such an entry can name a contract address.
- The facilitator code the API uses (x402 Stellar package 2.34.0) does not require `from` to be an ordinary account. It
  checks the function, the receiver, the amount, the expiry, that there are no inner calls and that every entry is
  signed. It simulates the signed transaction, so the account's `__check_auth` runs there. A payment outside the policy
  fails at that step.
- The paying side builds the transfer from its signer's `address` and signs with the signer's `signAuthEntry`. The
  underwriter now passes an ordinary key, so `from` is its own account. To pay from the agent account, its signer must
  have the account's `C…` address and sign with the agent key.
- When the signer reports the agent key as the key that signed, the Stellar SDK writes the signature as
  `[{public_key, signature}]`. That is exactly the account's `Signature` type. We checked this offline by signing an
  entry for a `C…` address with the SDK.
- The account needs USDC. A contract holds USDC without a trustline. The policy must list USDC and the API's `payTo`.
- The facilitator refuses a payment whose network fee is above 50,000 stroops. The account's check adds some cost. The
  testnet payment stayed under that cap; its fee is in `accounts_testnet.json`.
- The facilitator the API calls is a hosted service. It may run another version of this code.

## The post-quantum account

Ed25519, which signs ordinary Stellar accounts, would fall to a large quantum computer. ML-DSA is the NIST standard
built to resist one. Protocol 30 added ML-DSA verification as a host function (CAP-87). This account uses it.

### Rules

- The account stores one 1,312-byte ML-DSA-44 public key.
- To approve anything, the key holder signs the 32-byte payload the network asks every account to sign. The signature
  is 2,420 bytes.
- The contract checks it with `env.crypto().ml_dsa_44_verify(public_key, payload, signature, context)`. This is pure
  ML-DSA (not the pre-hashed variant) with an empty context string. A signature made with any other context is refused.
- A good signature approves any call. A wrong, changed or truncated signature, a signature by another key, or a
  signature over another payload is refused.
- `rotate(new_key)` replaces the key. It needs a signature by the current key.

In the tests, and on testnet, this account is the buyer that confirms an invoice through the real register's `ack`. A signature for one
claim cannot be used for another claim, and a signature by another key is refused.

### What it does not protect against

- It protects only this account's approvals. The seller, the financier, the register's governance keys and the account
  that submits the transaction still use ed25519.
- Every transaction needs a source account that pays the fee. Today that is an ed25519 account. Forging it does not let
  anyone approve a call for this account, but it can spend that account's fees.
- There is no spending policy. A good signature approves everything.
- Signatures are about 38 times larger than ed25519 signatures, so each approval makes the transaction bigger.
- A lost key cannot be recovered. A leaked seed gives full control.

### Signing outside the contract

[`scripts/pq-sign.ts`](../scripts/pq-sign.ts) makes keys and signs payloads with the same scheme:

```sh
node scripts/pq-sign.ts keygen                  # prints {seed, public_key}
PQ_SEED=<seed> node scripts/pq-sign.ts sign <32-byte payload in hex>
```

The 32-byte seed is the secret key. Signing is hedged: two signatures of one payload differ, and both verify. A test
checks that a key and a signature made by the script are accepted by the contract, and that the script and the
contract's test library derive the same key from the same seed.

## Measured costs and sizes

Measured on 2026-12-17 in the soroban-sdk 30.0.0 test host, with the contracts as compiled wasm. Testnet allows
400,000,000 instructions per transaction.

| What | CPU instructions | Memory, bytes |
|---|---|---|
| One ML-DSA-44 check inside `__check_auth`: decode key 849,110, decode signature 37,888, verify 686,690 | 1,573,688 | |
| The post-quantum account's whole `__check_auth` | 1,884,394 | 1,201,136 |
| A buyer with the post-quantum account confirms an invoice (`ack`), whole transaction | 2,695,267 (0.67% of the limit) | 2,445,355 |
| The agent key pays 1 USDC from the agent account, whole transaction | 1,577,470 | 1,248,128 |

| Contract | Wasm size, bytes |
|---|---|
| `agent_account.wasm` | 10,613 |
| `pq_account.wasm` | 3,818 |

## Running the tests

```sh
cargo test -p agent-account -p pq-account              # 29 tests that need no build
stellar contract build                                 # from the repository root
cargo test -p agent-account -p pq-account --release -- --ignored --nocapture
pnpm install && pnpm test:pq                           # the signing script
```

The second `cargo test` runs the compiled contracts, confirms an invoice in the register with a post-quantum signature
and prints the costs above.
