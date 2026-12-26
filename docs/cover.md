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
| An underwriter puts 100.00 USDC into the cover pool | `DEPOSITED` | [2c85ee10](https://stellar.expert/explorer/testnet/tx/2c85ee1073a3f35c1054314fe481317bb9b2b10db1f41def27dc994a6ea5318b) |
| A financier takes the buyer's first invoice for 3.55 USDC | `PLEDGED` | [bdb87eb2](https://stellar.expert/explorer/testnet/tx/bdb87eb27a8e43cdde4024b355bd44341fe566abf93664ab829af13745a2fcda) |
| The buyer pays 4.44 USDC, 30 days before the due date | `PAID` | [a0c21669](https://stellar.expert/explorer/testnet/tx/a0c21669f0e243c19ea11e4a8284e9da0c63a5fcc653e38eb5621425772e3d6c) |
| Anyone shows the passport the paid invoice; it records "paid by the due date" | `OBSERVED` | [9551c37f](https://stellar.expert/explorer/testnet/tx/9551c37f005509df1707b4da86621b5bd3b8524396b7c5bcd68dde9460ea855e) |
| The seller invents an invoice to the same buyer, has it financed and paid, and shows the passport | `NotProven` | None. Refused in simulation, not sent |
| The same financier takes the buyer's next invoice, due in 240 seconds, for 7.99 USDC | `PLEDGED` | [85648b46](https://stellar.expert/explorer/testnet/tx/85648b46dd4932adfbd208acfc83ff886fa04f1c36bf4fa953be6f59f3711b40) |
| The financier buys cover on 7.19 USDC for 0.18 USDC: 2.5%, 0.5 points under a new buyer's rate | `COVERED` | [41456e7b](https://stellar.expert/explorer/testnet/tx/41456e7bb1db99bc7c29164ac5b6782c3ac79884053a4adc12fffe698d40bb45) |
| The financier tries to buy cover on the same invoice again | `AlreadyCovered` | [2d9d87bc](https://stellar.expert/explorer/testnet/tx/2d9d87bc508e251b294e834d4678881ed7c9cb362b1879bc28ddf59545c39d4b) |
| The financier tries to claim before the due date and the wait have passed | `TooEarly` | None. Refused in simulation, not sent |
| Anyone shows the passport the unpaid invoice after its due date; it records "overdue" | `OBSERVED` | [a280e14b](https://stellar.expert/explorer/testnet/tx/a280e14bdf36d11f13bf921fda35f558d119b125d93fd418cd9fbb61caaed105) |
| The financier asks for cover on the buyer's third invoice, due in a month, while the second is unpaid | `BuyerLate` | None. Refused in simulation, not sent |
| The financier claims: the pool pays 7.19 USDC and takes the invoice over in the register | `CLAIMED` | [6c320c2f](https://stellar.expert/explorer/testnet/tx/6c320c2feb5e93e495e2033feb4b07fa2b565ef2c964e2b14c45ac3801376528) |
| The buyer pays the 9.99 USDC late; the register sends it to the pool | `PAID` | [ad8a0af7](https://stellar.expert/explorer/testnet/tx/ad8a0af73038eeb355dcce171d27339286f8d85be7f7703276655ae9ab606d40) |
| Anyone shows the passport the late payment; it records "paid late" | `OBSERVED` | [07a9382c](https://stellar.expert/explorer/testnet/tx/07a9382c8229d7e958803731bdb9eb67d4a3b6924ea513a6507c74195be0a44f) |
| Anyone tells the pool it was paid back; the claim no longer counts against the buyer and the seller | `RECOVERED` | [c36dac45](https://stellar.expert/explorer/testnet/tx/c36dac45e8eeb6b35ee695a6b1507b87cbe6be51811d3367fb1da888aa06440f) |
| The underwriter takes out 98.59 USDC for the 100.00 put in | `REDEEMED` | [fcc5d9de](https://stellar.expert/explorer/testnet/tx/fcc5d9de64f5d49e9feddf7711348d01905d81901b310f401622d76e60eb9941) |

The buyer's first invoice, paid by its due date, set the rate for the second at 2.5% of the cover, against 3% for a buyer with no record. The claim paid 7.19 USDC; the buyer's late payment of 9.99 USDC then reached the pool, and the underwriter took out 98.59 USDC for the 100.00 put in. Buyers from earlier claims still owed the pool 60.07 USDC, next to 4071.24 on hand. Whoever arrives pays for a share of that debt, and whoever leaves before it is paid does not get it. Ran on testnet, version 3.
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
