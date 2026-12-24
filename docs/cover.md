# A payment record, and cover priced from it

Two contracts that call the register: a **passport** that keeps each buyer's and each seller's payment record, and a
**cover pool** that insures financed invoices at a rate set by that record. Neither needed a change to the register.

## Why

A financier who takes an invoice carries two risks. The register removes the first: that the invoice is fake or was
already sold. The second is that the buyer pays late or never. Lenders price that from a payment history, and a small
seller's buyers often have none that the lender can see. Trade-credit insurance exists for this, but it is sold
policy by policy, on the insurer's own data.

The register already knows when each financed invoice falls due and whether it was paid. The passport turns that into
a record anyone can read, and the cover pool shows one use of it.

## The passport

[`contracts/passport`](../contracts/passport/src/lib.rs). Anyone can call `observe(key)` with a financed invoice. The
passport reads the register at that moment and records what the ledger clock proves:

| Entry | Recorded when the register shows |
|---|---|
| Financed | the invoice has a financier (counted once) |
| Paid by the due date | the invoice paid, while the ledger time is not past the due date |
| Overdue | the invoice unpaid, after the due date |
| Late now | an overdue invoice that nobody has shown paid or closed since |
| Paid late | the invoice paid, after it was seen overdue |
| Paid, time unknown | the invoice paid, first seen after the due date and never seen overdue |
| Disputed, closed elsewhere | a dispute; a release by the financier |

No reporter is trusted: a reading is the same whoever asks for it. What goes into the register still has to be proven, so
the passport is strict about what counts:

- A **buyer** is counted only if a government signature or the buyer's own says who owes the money. A stranger who writes
  down a tax number cannot touch that company's record.
- An invoice that rests on the **seller's word alone** counts for nobody. The passport refuses it.
- A **due date** counts only if the passport saw the invoice before it. An old invoice shown for the first time makes
  nobody late or punctual.
- A **foreign or hidden buyer** has no record, because nobody can look it up. The invoice counts for the seller only.
- A dispute that the buyer wins means the money was never owed, so it takes back an "overdue" from before.

A record is kept under the register's `buyer_ref`: the hashed tax number, or the hashed account of a buyer that confirmed
the invoice itself. No name or tax number is stored.

The register keeps no payment time, so "paid by the due date" has to be seen before the due date passes. A keeper that
calls `observe` after each payment and on each due date keeps "time unknown" near zero. Any account can be that keeper.

## The cover pool

[`contracts/cover`](../contracts/cover/src/lib.rs). Underwriters deposit USDC for shares, as in the
[vault](notes-and-vault.md#the-invoice-vault).

1. **Buy.** The holder of a financed invoice pays a premium. The pool sets aside a fixed share of the advance that has not
   come back. It never looks at the amount written on the invoice, only at the advance that the register has on record.
2. **Price.** The rate starts at a base for a buyer with no record. Each invoice the buyer paid by its due date takes
   some off, and each one seen overdue adds more. The rate stays between a floor and a ceiling. Disputes do not count,
   because the pool pays nothing on them. All of this is fixed when the pool is made.
3. **Claim.** If the invoice is still unpaid a set time after the due date, the holder claims. In the same transaction
   the pool pays and takes the invoice over with the register's `transfer_pledge`, so whatever the buyer pays later comes
   to the pool.
4. **End.** Once the invoice is paid, closed, or sold by the holder, or nobody has claimed in time, anyone can end the
   cover and free the money set aside. A disputed invoice cannot be claimed: a dispute is about the goods, not about
   whether the buyer can pay.

### What it refuses

| Refused | Why |
|---|---|
| An invoice without a government signature | Its buyer and amount would be the seller's word |
| A buyer with an overdue invoice that nobody has seen paid | It is failing to pay right now |
| An invoice that is due, or due too soon | Bad news travels faster than the ledger |
| An advance far below what is owed | The pool counts the debt once it has paid, so the two must be close |
| More on one buyer or one seller than a set amount | One cheat can take only that much, once for each tax number: an unpaid claim counts for good |
| More on all foreign and hidden buyers together than two buyers' worth | They have no record to lose, and cannot dispute in the register. They also pay the ceiling |
| Crumbs, once half of its 64 places are taken | Nobody can fill the whole pool with tiny covers. They can fill half of it, and then small invoices have to wait |

### What a share is worth

Leaving and arriving have different prices, so that nobody gains by stepping in just before a payment or out just before a
claim:

- **Arriving**, an underwriter pays for the premiums not yet earned and for everything buyers still owe the pool on claims
  it paid.
- **Leaving**, an underwriter gives up the premiums on open cover, and all of any cover that is overdue or about to fall
  due. Money set aside for open cover stays in.

## The run on testnet

`node eval/cover_check.ts testnet`. One buyer, two invoices.

<!-- numbers:cover -->
| Step | Result | Transaction |
| --- | --- | --- |
| An underwriter puts 100.00 USDC into the cover pool | `DEPOSITED` | [de9c37b1](https://stellar.expert/explorer/testnet/tx/de9c37b149d00ae1e2bb819fe007547916fb9ae6c368a95683b626e554a19ae5) |
| A financier takes the buyer's first invoice for 3.55 USDC | `PLEDGED` | [49a70767](https://stellar.expert/explorer/testnet/tx/49a7076712e7ce112cbc8b67f0db1e1eae58c79508a2db095c7a1e2aec0b8b61) |
| The buyer pays 4.44 USDC, 30 days before the due date | `PAID` | [009a6586](https://stellar.expert/explorer/testnet/tx/009a6586640ad7f666a92248818f9c71f79a744143d055cd54bfc0c4243ed796) |
| Anyone shows the passport the paid invoice; it records "paid by the due date" | `OBSERVED` | [e6c595d2](https://stellar.expert/explorer/testnet/tx/e6c595d25e59e4c2326a39375b0215c2082534729c020d82118dc3939f5d09d5) |
| The seller invents an invoice to the same buyer, has it financed and paid, and shows the passport | `NotProven` | None. Refused in simulation, not sent |
| The same financier takes the buyer's next invoice, due in 240 seconds, for 7.99 USDC | `PLEDGED` | [1872e976](https://stellar.expert/explorer/testnet/tx/1872e976e798e321ada61d3200f923d7c66e5e554400d173a03d96f4e83edbd4) |
| The financier buys cover on 7.19 USDC for 0.18 USDC: 2.5%, 0.5 points under a new buyer's rate | `COVERED` | [7c00de4b](https://stellar.expert/explorer/testnet/tx/7c00de4bdaeabefe0a303db8ce82d2eb32f791e2847c7cc3d326f96d9f29e936) |
| The financier tries to buy cover on the same invoice again | `AlreadyCovered` | [12c97088](https://stellar.expert/explorer/testnet/tx/12c97088749a441c396deaf2d9e691fb44ac2586be30eee5eafa1b89fece55cd) |
| The financier asks for 15.18 USDC of cover on a third invoice to the same buyer: with the second, more than 10% of the pool | `PartyLimit` | None. Refused in simulation, not sent |
| The financier tries to claim before the due date and the wait have passed | `TooEarly` | None. Refused in simulation, not sent |
| The underwriter tries to take out everything, including the money set aside for the cover | `NotEnoughFree` | [2db7f778](https://stellar.expert/explorer/testnet/tx/2db7f778bf01c5880c619e1860fc8a466b90012e0e9680dde125c69d76f542a4) |
| Anyone shows the passport the unpaid invoice after its due date; it records "overdue" | `OBSERVED` | [a7ca0593](https://stellar.expert/explorer/testnet/tx/a7ca0593a6d3dd70df34438cb99ef206d912003d60a8dd94f135b2b6ab7f101e) |
| The financier asks for cover on the buyer's third invoice, due in a month, while the second is unpaid | `BuyerLate` | None. Refused in simulation, not sent |
| The financier claims: the pool pays 7.19 USDC and takes the invoice over in the register | `CLAIMED` | [ad0513de](https://stellar.expert/explorer/testnet/tx/ad0513de4b84eb4d8c4e904fdd925e6d8fbe787520664a7ba1aaaa886842b101) |
| The buyer pays the 9.99 USDC late; the register sends it to the pool | `PAID` | [b30f8a06](https://stellar.expert/explorer/testnet/tx/b30f8a06f0a7c4d2a2c0c4580827a2c4794cbcbbfccc95c70a2c23861c692d4b) |
| Anyone shows the passport the late payment; it records "paid late" | `OBSERVED` | [9b73b074](https://stellar.expert/explorer/testnet/tx/9b73b0748d665e97ae68e8043a85cf1d0b7284473656b53d844157d486b714f6) |
| Anyone tells the pool it was paid back; the claim no longer counts against the buyer and the seller | `RECOVERED` | [c7eb8762](https://stellar.expert/explorer/testnet/tx/c7eb8762c8ba2aed1407919b61f9eed850f01ae42d9c0cbd8c4f662e994d5fd0) |
| The underwriter takes out 102.98 USDC for the 100.00 put in | `REDEEMED` | [6f5da0e8](https://stellar.expert/explorer/testnet/tx/6f5da0e8e295190998aaae5cda378a8d20b8872b4c1d269b347667b7856afb99) |

The buyer's first invoice, paid by its due date, set the rate for the second at 2.5% of the cover, against 3% for a buyer with no record. The claim paid 7.19 USDC; the buyer's late payment of 9.99 USDC then reached the pool, and the underwriter took out 102.98 USDC for the 100.00 put in. Ran on testnet, version 2.
<!-- /numbers -->

<!-- numbers:cover_contracts -->
| Contract | Address | Size |
| --- | --- | --- |
| Passport | [`CCZZACC6ACMAKU5YJDFQKEMNC3T4YHMAXVOJVOYWGT5GXEQYBMOQSEPM`](https://stellar.expert/explorer/testnet/contract/CCZZACC6ACMAKU5YJDFQKEMNC3T4YHMAXVOJVOYWGT5GXEQYBMOQSEPM) | 10,633 bytes |
| Cover pool | [`CB35DAY5HXGNEVDEMCOLKNOMMV6FF4MKTE5GUOOBMFN3EXQQEKLOJTZX`](https://stellar.expert/explorer/testnet/contract/CB35DAY5HXGNEVDEMCOLKNOMMV6FF4MKTE5GUOOBMFN3EXQQEKLOJTZX) | 39,699 bytes |
<!-- /numbers -->

### What the calls cost

<!-- numbers:cover_calls -->
| Call | Instructions | Share of the limit | Memory | Entries read and written |
| --- | --- | --- | --- | --- |
| `cover.deposit`, first | 981,251 | 0.2% | 1.3 MB | 8 and 5 |
| `passport.observe`, first sight | 1,406,047 | 0.4% | 2.5 MB | 8 and 3 |
| `passport.observe`, paid by the due date | 1,495,166 | 0.4% | 2.5 MB | 8 and 3 |
| `cover.buy` | 4,776,163 | 1.2% | 4.0 MB | 18 and 10 |
| `passport.observe`, overdue | 1,507,225 | 0.4% | 2.5 MB | 8 and 3 |
| `cover.claim`, takes the invoice over | 2,752,017 | 0.7% | 2.8 MB | 13 and 8 |
| `cover.buy`, 64th open cover | 7,340,474 | 1.8% | 4.3 MB | 18 and 10 |
| `cover.redeem`, 64 overdue covers | 53,085,313 | 13.3% | 17.1 MB | 74 and 5 |
| `cover.claim`, 64 open covers | 4,458,069 | 1.1% | 3.1 MB | 13 and 8 |

One transaction may use 400,000,000 instructions, 41.9 MB of memory and 400 entries.
<!-- /numbers -->

Pricing a share reads every open cover from the register, so there is a limit of 64.

## What the first version got wrong

The first pool and passport ran on testnet from 20 to 24 December 2026. A review of our own code then found ways to take
underwriters' money, and we replaced both contracts. They cannot be upgraded, so the corrected ones have new addresses;
the old ones are listed in [`deployments/testnet.json`](../deployments/testnet.json) under `replaced`.

| What was possible | What stops it now | Test |
|---|---|---|
| A buyer with an unpaid overdue invoice still got cover, at the ceiling rate | Refused while it is late | `a_known_defaulter_gets_no_cover_on_the_last_day` |
| A buyer could pay a claim back late, deposit just before, and take most of the payment out as an underwriter | Arriving costs a share of all that buyers still owe | `a_late_buyer_cannot_take_its_payment_back_as_an_underwriter` |
| A huge invoice with a tiny advance was covered on the amount written down | Cover follows the advance | `cover_follows_the_advance_and_not_the_amount_written_down` |
| A deposit that left again could lift the limits | The limits are amounts too, and money promised to covers stays | `a_passing_deposit_lifts_no_limit` |
| Underwriters could leave just before a claim | Leaving gives up all of a cover that is overdue or about to fall due | `leaving_before_a_claim_does_not_avoid_it` |
| Tiny covers could fill every place | The second half is for covers of a fair size | `nobody_can_close_the_pool_with_crumbs` |

All of them are in [`attacks.rs`](../contracts/cover/tests/attacks.rs), which also runs random calls and checks the sums
after each one.

## On the live site

- **The project plays the buyers (MOCK).** No visitor comes back in 60 days to pay a made-up invoice. When a pool holds more than
  eight, the demo treasury pays the oldest ones, so small invoices always find a place. It pays only invoices signed with a TEST
  key, and also those the pool has paid a claim on, a day later.
- **The passport is kept up to date.** After each sync of the explorer, the service asks the passport to read the
  financed invoices whose state changed or whose due date has passed, and pays those fees from its testnet key. Load-test
  invoices are left out. Anyone else may make the same calls.
- **Every financed invoice shows its record** in the [explorer](https://pledge.prashantthakur.dev/explorer), with what
  cover on it would cost now, or why there is none.
- **Anyone can check a party** there, by GSTIN, account or reference. A GSTIN is hashed in the browser, so only the hash
  reaches the service.
- **Anyone can work out a premium** on the [market page](https://pledge.prashantthakur.dev/market#price), with the
  contract's own sums. `apps/web/test/cover-math.test.ts` checks them against the recorded run.
- **Buyers see their own record** on the [buyer desk](https://pledge.prashantthakur.dev/buyer), and the rate it earns.
- **Financiers insure and claim** on the [financier desk](https://pledge.prashantthakur.dev/factor). A button marked MOCK
  asks the demo seller for an invoice due in three minutes, so the whole cycle fits in one visit.
- **Visitors underwrite too**, on the same desk.
- **The underwriting program reads it.** `pnpm agent` turns an invoice down when its buyer is late now, or when more than
  a quarter of the buyer's financed invoices were seen overdue or disputed.
- **The project funded the pool.** The deposits are on the
  [evidence page](https://pledge.prashantthakur.dev/evidence#contracts). The depositors' keys were not kept.

## Limits

- **A record can be built on purpose.** Anyone may pay an invoice, so a company can give its buyer a good record with
  signed invoices of its own. With real government keys each of those is a tax declaration. With TEST keys it costs
  nothing, and the passport says how many there were.
- **An advance paid by bank is only a number.** A financier whom the seller named may take an invoice and pay by bank. The register then
  writes down the advance that the financier states, and cannot see whether it was paid. It keeps no field that says so, and the pool
  cannot ask. So the pool's contract would insure an advance that never happened, up to the limit for one party. Our desk offers no cover on
  such an invoice, but anyone can call the contract without our desk. A pool for real money needs a register that keeps that field.
- **One company can still cheat once.** It can finance its own invoice from a second account and claim when its buyer does
  not pay. That costs the pool at most the limit for one party, and that account can never do it again. In India a company
  has a tax number for each state it works in, so whoever links tax numbers to accounts should link all numbers of one company
  to one account. The first ten characters after the state code show that they belong together.
- **A claim counts for good, also against a buyer who was right.** If a buyer wins its dispute after the pool has paid a claim, the
  passport takes back the late mark, but the pool goes on counting the claim against that buyer's limit.
- **A payment can be made to fail.** `pay` sends the money to whoever holds the invoice. A holder that passes it to an account which
  cannot receive the token makes the buyer's payment fail, and the buyer then looks late. The buyer's answer is a dispute, which
  needs a tax number linked to its account.
- **No payment during a dispute.** The register takes none until the dispute is over. If that is after the due date, the buyer is
  late from that moment, and the cover can already be past its claim window. A real pool needs a window longer than the longest
  dispute, which is 30 days.
- **The record covers only invoices financed through the register.** A buyer's payments elsewhere do not count. A seller who
  was paid elsewhere can leave the invoice open here until it counts as overdue. The buyer's answer is a dispute.
- **The testnet pool waits one minute** after the due date before a claim, and sells cover until one minute before it, so
  that the cycle runs in one sitting. A real pool would use weeks.
- **The service's readings are minutes apart.** An invoice paid just before its due date may be read after it, and is then
  counted as "paid, time unknown". Anyone can call the passport sooner.
- **Every invoice in the run is signed with a TEST key.** The passport counts them, so a reader can leave them out.
- **The cover pool is not insurance in law.** Selling cover to the public needs a licence in most countries. On testnet
  it shows the mechanism.
- Neither contract is audited.
