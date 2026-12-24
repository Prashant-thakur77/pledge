# Notes and the vault

Two contracts build on the register. Notes let a financier sell a financed invoice in pieces. The vault lets many
people fund invoices together under fixed rules. Neither changes the register. Both use only its public functions.

## Receivable notes

`contracts/note` and `contracts/notes`.

A note is a token for one financed invoice. It follows SEP-41, so any wallet or exchange contract can hold and move it.
One note stands for one unit of the payment token still owed. A paid invoice redeems at par.

How a note is made:

1. A financier owns an open invoice in the register.
2. The financier calls `issue(owner, key)` on the notes contract.
3. The notes contract deploys a note token for the invoice. Its address comes from the invoice key.
4. It mints `owed - paid` notes to the financier.
5. It hands the invoice to the note with the register's `transfer_pledge`.

From then on the buyer's payments go to the note. The financier can sell notes to anyone.

Rules:

- Only the invoice's owner can issue, and only while the invoice is financed and open (pledged or partly paid).
- An invoice gets one note, ever. The address is fixed by the key, and a second issue is refused.
- Notes can be redeemed once no more money will come: the invoice is paid, released or cancelled, or it is more than 30
  days past due.
- Each redemption pays `amount * cash / supply` and burns the notes. `cash` is the money the note holds now.
- Every holder gets the same share whatever order they redeem in. Rounding moves a payout by at most as many smallest
  units as there are holders. A test tries every order for three holders, and a property test tries random splits.
- A payment that arrives after some holders redeemed raises the value of the notes still out.

Refusals and their codes:

| Contract | Code | Name | When |
|---|---|---|---|
| notes | 1 | NotFound | The register has no such invoice |
| notes | 2 | NotOwner | The caller does not own the invoice |
| notes | 3 | NotOpen | Not financed, disputed, or closed |
| notes | 4 | AlreadyIssued | The invoice already has a note |
| note | 1 | NotRedeemable | Still open and not 30 days past due |
| note | 2 | BadAmount | Zero or negative |
| note | 3 | InsufficientBalance | More than the holder has |

Token errors are 100 to 103: negative amount, balance too low, allowance too low, allowance expiry in the past.

## The invoice vault

`contracts/vault`.

The vault is a pool of one asset, USDC on testnet. Depositors get shares. The shares are a SEP-41 token, and the
deposit and redeem functions follow SEP-56: `asset`, `total_assets`, `convert_to_shares`, `convert_to_assets`,
`preview_deposit`, `preview_redeem`, `max_deposit`, `max_redeem`, `deposit`, `redeem`.

The policy is set when the vault is made and never changes. `policy()` returns it.

| Field | Meaning | Example |
|---|---|---|
| `registry` | The register | |
| `asset` | What depositors bring and invoices are paid in | USDC |
| `min_level` | Weakest proof accepted. 3 means a government signature | 3 |
| `max_advance_bps` | Largest advance as a share of what the buyer owes | 8000 (80%) |
| `max_seller_bps` | Largest share of total assets advanced to one seller | 2500 (25%) |
| `max_term_days` | Latest due date, in days from financing | 120 |
| `allow_test_keys` | Accept invoices signed with demonstration keys | true on testnet |

### Financing

A seller offers an invoice to the vault by calling the register's `ask` with `financier` set to the vault's address,
`token` set to the vault's asset, and `min_advance` set to the advance the seller wants. Anyone can then call
`finance(key)`. No signature is needed.

`finance` checks, in order:

1. The vault holds fewer than 64 open positions.
2. The invoice is in the register and nobody has financed it.
3. The offer names the vault and is in the vault's asset.
4. The proof level is at least `min_level`.
5. The invoice was not signed with a test key, unless the policy allows it.
6. The invoice is not yet due, and falls due within `max_term_days`.
7. The vault has the advance in cash.
8. The seller's open advances, with this one, stay within `max_seller_bps` of total assets.
9. The register's `lock` takes the invoice for the vault and fixes what is owed.
10. The advance is at most `max_advance_bps` of what is owed.

Then the vault pays the seller named in the record. If any step fails, nothing happens, including the lock.

The buyer repays through the register's `pay`. The money comes to the vault because the vault owns the invoice.
`settle(key)` removes a paid, released or cancelled position. Anyone can call it.

### Valuation

Total assets are the cash on hand plus each open position. A position counts at the advance, or at what is still owed
if that is less. It counts as nothing while the buyer disputes it, and once it is more than 30 days past due. A late
payment still arrives as cash. The profit on an invoice shows up as it is repaid.

### The first depositor

The vault adds 1,000 virtual shares and 1 virtual unit of assets to every conversion. Shares carry three more decimals
than the asset. An attacker who deposits one unit and then sends a large sum straight to the vault loses about half of
it. The next depositor loses under 0.1%. A test runs this attack.

Refusals and their codes:

| Code | Name | When |
|---|---|---|
| 1 | BadPolicy | A policy value is out of range |
| 2 | BadAmount | Zero or negative |
| 3 | NotFound | The register has no such invoice |
| 4 | NotOpen | Already financed, disputed or closed |
| 5 | NotForVault | No offer, or the offer does not name the vault |
| 6 | WrongToken | The offer is in another asset |
| 7 | LevelTooLow | Weaker proof than the policy |
| 8 | TestKey | Signed with a test key and the policy refuses them |
| 9 | TermTooLong | Due later than the policy allows |
| 10 | AlreadyDue | Already due |
| 11 | AdvanceTooHigh | Larger share of the debt than the policy allows |
| 12 | SellerLimit | The seller would hold too much of the vault |
| 13 | Full | 64 open positions |
| 14 | NotEnoughCash | Not enough cash for the advance or the redemption |
| 15 | NotClosed | Settle on an open invoice |
| 16 | UnknownPosition | The vault holds no position in the invoice |
| 17 | ZeroShares | The deposit is too small for one share unit |
| 18 | InsufficientBalance | Redeeming more shares than the owner has |

## Events

| Contract | Event | Topics | Data |
|---|---|---|---|
| notes | `issued` | key, owner | note, supply, token |
| note | `redeemed` | holder | amount, paid |
| vault | `financed` | key, seller | advance, owed |
| vault | `settled` | key | status |
| vault | `deposit` | from, receiver | assets, shares |
| vault | `withdraw` | owner, receiver | assets, shares |

Note and vault shares also emit the standard SEP-41 `transfer`, `approve`, `mint` and `burn` events.

## What these contracts do not protect against

- **Credit risk stays with holders.** If the buyer does not pay, note holders and vault depositors lose money. The
  register proves an invoice is real and financed once. It does not make the buyer pay.
- **Fraud risk is what the register removes.** A forged invoice fails the signature check. An invoice financed
  elsewhere cannot be locked again. That is the protection these contracts add on top of a plain pool.
- **The due date is the seller's word** for government-signed invoices. A seller can state an early date to pass the
  term rule. The position is then written down 30 days after that date.
- **Timing.** A vault deposit made just before a repayment shares in its profit. A depositor who hears of a dispute
  first can redeem before the write-down, if cash allows. Note holders who redeem after the grace period miss any
  later payment.
- **The vault can fill up.** Unpaid positions stay open and count toward the 64. Removing them would let a defaulting
  seller borrow again, so the vault keeps them.
- **Redemptions need cash.** Money lent out cannot be redeemed until buyers repay.
- **Exchange rates in the tests are MOCK.** The INR invoices in the tests convert at a fixed rate set by hand.
- **Testnet records are signed with test keys.** A vault for real money should set `allow_test_keys` to false.

## Measured costs and sizes

Wasm sizes, from `stellar contract build` (stellar-cli 30.1.0, Rust 1.98.1):

| Contract | Bytes |
|---|---|
| `pledge_note.wasm` | 13,611 |
| `pledge_notes.wasm` | 4,399 |
| `pledge_vault.wasm` | 25,309 |

CPU instructions and memory of each call, with every contract compiled, including the register. Measured with the
test environment's cost estimate on 17 December 2026.

| Call | Instructions | Memory (bytes) | Entries read | Entries written |
|---|---|---|---|---|
| `notes.issue` (deploys the note) | 2,753,984 | 4,038,710 | 11 | 5 |
| `note.transfer` | 572,740 | 1,256,111 | 6 | 3 |
| register `pay` to a note | 934,131 | 1,337,839 | 10 | 6 |
| `note.redeem` | 1,525,949 | 2,509,331 | 11 | 5 |
| `vault.deposit` | 942,144 | 1,315,046 | 8 | 5 |
| `vault.finance`, government-signed, no open positions | 3,031,139 | 2,870,405 | 10 | 5 |
| `vault.redeem`, one open position | 1,625,898 | 2,533,607 | 11 | 5 |
| `vault.settle` | 1,219,222 | 2,512,226 | 5 | 1 |
| `vault.finance`, the 64th position | 45,870,134 | 13,964,648 | 73 | 6 |
| `vault.redeem`, 64 open positions | 43,991,069 | 13,581,955 | 74 | 5 |
| `vault.total_assets`, 64 open positions | 42,621,784 | 13,528,853 | 70 | 0 |

Valuing the vault reads every open position from the register, about 0.66 million instructions each. That is why the
cap is 64. Testnet's per-transaction limits on 17 December 2026 were 400 million instructions, 40 MiB of memory and
400 footprint entries. A full vault uses about 12% of the instructions, a third of the memory and under a fifth of the
entries.

## On testnet

Both run on testnet against the live register: the notes factory at
[`CCIX4FAZ…QS2C`](https://stellar.expert/explorer/testnet/contract/CCIX4FAZGAIJZS7V6CZ3MCSB7UECTKMLMZZL7IZ4UQFCWJ73DOXIQS2C)
and the vault at
[`CA4YZWX2…PH63`](https://stellar.expert/explorer/testnet/contract/CA4YZWX2MW4IUPRXNUIH7TYEXPF4AAVLIJCU4U72C3NQRXNH3F55PH63).
One run deposits, finances an invoice through the vault, splits a second invoice into notes, hands some notes on, lets
the buyers pay and redeems everything. It also asks the vault to finance an invoice it already holds, and asks for a
second note on one invoice; both are refused. Every step, its transaction, the share price before and after, each holder's payout, the fee of each call
and the caveats are in [`eval/results/notes_vault.json`](../eval/results/notes_vault.json), and the site's
[market page](https://pledge.prashantthakur.dev/market) is drawn from that file. Repeat it with
`node eval/notes_vault_check.ts testnet`.

On the site, anyone can deposit test USDC in the vault on the market page, offer an invoice to it from the seller desk,
and split a held invoice into notes from the financier desk. The vault lends one seller at most a quarter of what it
holds, so the project put test USDC into it with `node scripts/seed-market.ts testnet vault <usdc>`; the transactions
are in `deployments/testnet.json` under `vault_seed`. The depositors' keys were not kept, so the money stays in the vault.

The first call that creates a contract's storage pays rent for it, so the first fees of a new vault or note are far
above the later ones. The caveats in the result file say which calls those were.

Notes can also trade against USDC in a Soroswap pool. [Notes on Soroswap](soroswap.md) shows a testnet run.

## Running the tests

```sh
cargo test -p pledge-note -p pledge-notes -p pledge-vault
```

These run against the real register code. The notes tests deploy the compiled note from
`contracts/notes/tests/wasm/pledge_note.wasm`. After changing the note, build it and copy
`target/wasm32v1-none/release/pledge_note.wasm` there.

To run everything compiled, including the register, and print the costs above:

```sh
stellar contract build
cargo test -p pledge-notes -p pledge-vault --test compiled -- --ignored --nocapture
```

The compiled run also checks that the note in the tests matches the one just built.
