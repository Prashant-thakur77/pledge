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

The policy is set when the vault is made and never changes. `policy()` returns it. A vault buys only invoices with a
government signature; that is in the code and not in the policy.

| Field | Meaning | On testnet |
|---|---|---|
| `registry` | The register | |
| `asset` | What depositors bring and invoices are paid in | USDC |
| `min_advance` | Smallest advance | 1 USDC |
| `min_advance_bps` | Smallest advance as a share of what the buyer owes | 5000 (50%) |
| `max_advance_bps` | Largest advance as a share of what the buyer owes | 8000 (80%) |
| `max_seller_bps` | Largest share of total assets advanced to one seller | 2500 (25%) |
| `max_seller` | The same as an amount | 250 USDC |
| `max_term_days` | Latest due date, in days from financing | 120 |
| `allow_test_keys` | Accept invoices signed with demonstration keys | true |

### Financing

A seller offers an invoice to the vault by calling the register's `ask` with `financier` set to the vault's address,
`token` set to the vault's asset, and `min_advance` set to the advance the seller wants. Anyone can then call
`finance(key)`. No signature is needed.

`finance` checks, in order:

1. The vault holds fewer than 64 open positions.
2. The invoice is in the register and nobody has financed it.
3. The offer names the vault and is in the vault's asset.
4. The invoice has a government signature, and not one from a test key unless the policy allows it.
5. The invoice is not yet due, and falls due within `max_term_days`.
6. The advance is at least `min_advance`. Once 32 positions are open, it is also at least 1/64 of total assets, so that
   nobody can fill the whole vault with crumbs. They can fill half of it, and then small invoices have to wait.
7. The vault has the advance in cash.
8. What this seller's invoices cost the vault, with this one, stays within `max_seller_bps` of total assets and within
   `max_seller`. Invoices that were written off or cancelled keep counting.
9. The register's `lock` takes the invoice for the vault and fixes what is owed.
10. The advance is between `min_advance_bps` and `max_advance_bps` of what is owed.

Then the vault pays the seller named in the record. If any step fails, nothing happens, including the lock.

The buyer repays through the register's `pay`. The money comes to the vault because the vault owns the invoice.
`settle(key)` removes a paid, released or cancelled position, or one that is more than 30 days late. Anyone can call it.
Called again after a late buyer has paid, it takes that debt off the books.

### Two prices for a share

What an open invoice is worth is a guess until the buyer pays. With one guess for everybody, someone could step in just
before a payment, or out just before a loss, at the cost of the others. So the vault uses two:

| | A position counts at | A disputed one | More than 30 days late |
|---|---|---|---|
| **Leaving** (`redeem`, `total_assets`) | The advance, or what is still owed if that is less. After the due date it falls evenly to nothing over 30 days | Nothing | Nothing |
| **Arriving** (`deposit`, `assets_if_all_paid`) | Everything the buyer still owes | The same | The same, until a year after the due date |

The difference stays with the depositors who stay. `deposit` takes the fewest shares the caller accepts and `redeem` the
least money, so a price that moves in between undoes the call. SEP-56 has no such argument; the vault adds it.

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
| 7 | LevelTooLow | No government signature |
| 8 | TestKey | Signed with a test key and the policy refuses them |
| 9 | TermTooLong | Due later than the policy allows |
| 10 | AlreadyDue | Already due |
| 11 | AdvanceTooHigh | Larger share of the debt than the policy allows |
| 12 | SellerLimit | The seller would cost the vault more than the policy allows |
| 13 | Full | 64 open positions |
| 14 | NotEnoughCash | Not enough cash for the advance or the redemption |
| 15 | NotClosed | Settle on an open invoice |
| 16 | UnknownPosition | The vault holds no position in the invoice |
| 17 | ZeroShares | The deposit is too small for one share unit |
| 18 | InsufficientBalance | Redeeming more shares than the owner has |
| 19 | AdvanceTooSmall | Below the smallest advance, or a crumb for a vault that is half full |
| 20 | AdvanceTooLow | Smaller share of the debt than the policy allows |
| 21 | PriceMoved | The price of a share is worse than the caller agreed to |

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
  term rule. The position then starts to lose value on that date.
- **Hearing bad news first.** A depositor who learns before the due date that a buyer will not pay can still redeem at
  the price of a good invoice, if cash allows. Note holders who redeem after the grace period miss any later payment.
- **One seller can cost the vault its limit.** The limit belongs to the seller's account in the register. If the stewards
  bind a company to a new account, the vault sees a new seller.
- **It does not ask the passport.** The vault looks at the invoice and the seller, not at whether the buyer pays on time.
- **It cannot release an invoice.** If the buyer paid outside the ledger, the position stays open until it is written off.
- **Redemptions need cash.** Money lent out cannot be redeemed until buyers repay.
- **Exchange rates in the tests are MOCK.** The INR invoices in the tests convert at a fixed rate set by hand.
- **Testnet records are signed with test keys.** A vault for real money should set `allow_test_keys` to false.

## Measured costs and sizes

`stellar contract build && node eval/contract_costs.ts` measures the calls with every contract compiled, including the
register, in the test environment.

<!-- numbers:market_calls -->
| Call | Instructions | Share of the limit | Memory | Entries read and written |
| --- | --- | --- | --- | --- |
| `notes.issue` | 3,001,998 | 0.8% | 4.1 MB | 11 and 5 |
| `note.transfer` | 572,752 | 0.1% | 1.3 MB | 6 and 3 |
| `register.pay` to a note | 1,054,308 | 0.3% | 1.4 MB | 10 and 6 |
| `note.redeem` | 1,655,577 | 0.4% | 2.5 MB | 11 and 5 |
| `vault.deposit`, first | 952,993 | 0.2% | 1.3 MB | 8 and 5 |
| `vault.deposit` | 978,762 | 0.2% | 1.3 MB | 8 and 5 |
| `vault.finance`, government-signed, no open positions | 3,448,737 | 0.9% | 3.0 MB | 11 and 5 |
| `vault.redeem`, one open position | 1,794,414 | 0.4% | 2.6 MB | 11 and 5 |
| `vault.settle` | 1,408,066 | 0.4% | 2.6 MB | 5 and 1 |
| `vault.finance`, 64th position | 54,739,178 | 13.7% | 16.4 MB | 74 and 5 |
| `vault.total_assets`, 64 positions | 51,182,692 | 12.8% | 15.8 MB | 70 and 0 |
| `vault.redeem`, 64 positions | 52,565,669 | 13.1% | 15.9 MB | 74 and 5 |
| `vault.deposit`, 64 positions | 52,259,356 | 13.1% | 15.9 MB | 74 and 5 |
| `vault.settle`, writes one of 64 off | 2,649,380 | 0.7% | 2.7 MB | 7 and 3 |

One transaction may use 400,000,000 instructions, 41.9 MB of memory and 400 entries.
<!-- /numbers -->

Pricing a share reads every open position from the register. That is why the cap is 64.

## On testnet

<!-- numbers:vault_contracts -->
| Contract | Address | Size |
| --- | --- | --- |
| Notes, factory | [`CDHHNE5V4Q4XYAI7EIFRL5OYFQ7UMFTC6DOXKZBZAUAU44MBAH3COBN2`](https://stellar.expert/explorer/testnet/contract/CDHHNE5V4Q4XYAI7EIFRL5OYFQ7UMFTC6DOXKZBZAUAU44MBAH3COBN2) | 5,505 bytes; each note is 14,795 |
| Vault | [`CCIEYCZYQXCNVVL25KQETCU2IQXNVQVC25W7GHCHEYPKQU6PGQVIZEDM`](https://stellar.expert/explorer/testnet/contract/CCIEYCZYQXCNVVL25KQETCU2IQXNVQVC25W7GHCHEYPKQU6PGQVIZEDM) | 30,994 bytes |
<!-- /numbers -->

One run deposits, finances an invoice through the vault, splits a second invoice into notes, hands some notes on, lets
the buyers pay and redeems everything. It also asks the vault to finance an invoice it already holds, and asks for a
second note on one invoice; both are refused. Every step, its transaction, the share price before and after, each
holder's payout, the fee of each call and the caveats are in
[`eval/results/notes_vault.json`](../eval/results/notes_vault.json), and the site's
[market page](https://pledge.prashantthakur.dev/market) is drawn from that file. Repeat it with
`node eval/notes_vault_check.ts testnet`.

On the site, anyone can deposit test USDC in the vault, offer an invoice to it from the seller desk, and split a held
invoice into notes from the financier desk. The vault lends one seller at most a quarter of what it holds, so the project
put test USDC into it with `node scripts/seed-market.ts testnet vault <usdc>`. The transactions are in
`deployments/testnet.json` under `vault_seed`. The depositors' keys were not kept, so the money stays in the vault. Nobody pays a
made-up invoice, so when more than eight are open the demo treasury plays the buyer (MOCK) and pays the oldest ones.

The first call that creates a contract's storage pays rent for it, so the first fees of a new vault or note are far
above the later ones. The caveats in the result file say which calls those were.

### What the first vault got wrong

The first vault ran on testnet from 17 to 24 December 2026. A review of our own code found three faults in it:

- It priced a share the same for people who arrived and people who left. A buyer could deposit just before paying its own
  invoice and take part of that payment back. A depositor could leave between a loss and the write-down.
- A seller whose invoice was cancelled could borrow its full limit again.
- An invoice that was never paid kept its place for ever, so 64 bad invoices would have closed the vault.

The contract cannot be upgraded, so the corrected vault has a new address. The old one is listed under `replaced` in
`deployments/testnet.json`. The attacks are now tests in
[`attacks.rs`](../contracts/vault/tests/attacks.rs), which also runs random calls and checks the sums after each one.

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
