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
| Paid late | the invoice paid, after it was seen overdue |
| Paid, time unknown | the invoice paid, first seen after the due date and never seen overdue |
| Disputed, closed elsewhere | a dispute; a release by the financier |

Each entry rests on a reading of the register, not on anyone's report, so the record needs no trusted reporter. The
record of a buyer is kept under the register's `buyer_ref`: the hashed tax number, or the hashed account of a buyer
that acknowledged the invoice itself. No name or tax number is stored.

The register keeps no payment time, so "paid by the due date" has to be seen before the due date passes. A keeper that
calls `observe` after each payment and on each due date keeps "time unknown" near zero. Any account can be that keeper.

## The cover pool

[`contracts/cover`](../contracts/cover/src/lib.rs). Underwriters deposit USDC for shares, as in the vault.

1. **Buy.** The holder of a financed invoice, before it is due, pays a premium. The pool sets aside the cover: a fixed
   share of what is still owed.
2. **Price.** The rate starts at a base for a buyer with no record. Each invoice the buyer paid by its due date takes
   some off; each one seen overdue or disputed adds more. The rate stays between a floor and a ceiling. All of these are
   fixed when the pool is made.
3. **Claim.** If the invoice is still unpaid a set time after the due date, the holder claims. In the same transaction
   the pool pays and takes the invoice over with the register's `transfer_pledge`, so whatever the buyer pays later comes
   to the pool.
4. **End.** Once the invoice is paid, closed or disputed, or the holder sells it, anyone can end the cover and free the
   money set aside. A disputed invoice cannot be claimed: a dispute is about the goods, not about whether the buyer
   can pay.

Underwriters can take out only the money that is not set aside, and the pool sets aside at most a fixed share of what
it holds.

## The run on testnet

`node eval/cover_check.ts testnet`. One buyer, two invoices.

<!-- numbers:cover -->
| Step | Result | Transaction |
| --- | --- | --- |
| An underwriter puts 20.00 USDC into the cover pool | `DEPOSITED` | [927a62e5](https://stellar.expert/explorer/testnet/tx/927a62e5bdac70d9fbb9ca1f20925ad46a83af4003619ffb4b79a16375de5e88) |
| A financier takes the buyer's first invoice for 3.55 USDC | `PLEDGED` | [744ae273](https://stellar.expert/explorer/testnet/tx/744ae273b43bcbc7490618dcffc9f51c293f39d77189474a4ae66b9effb96f42) |
| The buyer pays 4.44 USDC, 30 days before the due date | `PAID` | [717a0907](https://stellar.expert/explorer/testnet/tx/717a0907713d8a93beb2a7bb6303927809074ae1da887dbc2de953efdbb50be5) |
| Anyone shows the passport the paid invoice; it records "paid by the due date" | `OBSERVED` | [4b9af3ac](https://stellar.expert/explorer/testnet/tx/4b9af3acf3833c7448edc0ec7ef912a9332dea6a1cbb3b70941a8f74faedf2f6) |
| The same financier takes the buyer's next invoice, due in 150 seconds, for 7.99 USDC | `PLEDGED` | [070933db](https://stellar.expert/explorer/testnet/tx/070933dbbcf763bcb59b4e9dfa9bbbb6809d9fbe41923096aa272803424f7312) |
| The financier buys cover on 8.99 USDC for 0.22 USDC: 2.5%, 0.5 points under a new buyer's rate | `COVERED` | [0320b33e](https://stellar.expert/explorer/testnet/tx/0320b33e08f06e683b991d1e479b16e5ef69b1d25df185da4bfe3c482117c68d) |
| The financier tries to buy cover on the same invoice again | `AlreadyCovered` | [3dc21a81](https://stellar.expert/explorer/testnet/tx/3dc21a81a0eeba8ee9a03b813ef191c0f32270c0774322ecfd5bd93ec1c3c732) |
| The financier tries to claim before the due date and the wait have passed | `TooEarly` | None. Refused in simulation, not sent |
| The underwriter tries to take out everything, including the money set aside for the cover | `NotEnoughFree` | [1630648c](https://stellar.expert/explorer/testnet/tx/1630648cd43be2f3b83e2757f46a97cfdbc009b7f03397ba503cd06aad87ac3b) |
| Anyone shows the passport the unpaid invoice after its due date; it records "overdue" | `OBSERVED` | [24d41411](https://stellar.expert/explorer/testnet/tx/24d41411cf54f6880a8b55829f599ca99630102caccf409dc8df696e6ac43e3d) |
| The financier claims: the pool pays 8.99 USDC and takes the invoice over in the register | `CLAIMED` | [64412903](https://stellar.expert/explorer/testnet/tx/64412903f6c7ccb310d417e0efadbe94cec981ce62fa7444a6333981f57a0c47) |
| The buyer pays the 9.99 USDC late; the register sends it to the pool | `PAID` | [90a29497](https://stellar.expert/explorer/testnet/tx/90a29497739a592620941f2757de641b62e1b1072315521e8c8c161374ee86df) |
| Anyone shows the passport the late payment; it records "paid late" | `OBSERVED` | [a03315ac](https://stellar.expert/explorer/testnet/tx/a03315ac91948c02921b5235442f0991c42612482d59e7360e501c1e29820772) |
| The underwriter takes out 21.22 USDC for the 20.00 put in | `REDEEMED` | [f1ead3df](https://stellar.expert/explorer/testnet/tx/f1ead3df51e4be74e62cbd4532b0fa1f149933aeaaa591ab6c67c4b0bba84b47) |

The buyer's first invoice, paid by its due date, set the rate for the second at 2.5% of the cover, against 3% for a buyer with no record. The claim paid 8.99 USDC; the buyer's late payment of 9.99 USDC then reached the pool, and the underwriter took out 21.22 USDC for the 20.00 put in. Ran on testnet, version 2.
<!-- /numbers -->

<!-- numbers:cover_contracts -->
| Contract | Address |
| --- | --- |
| Passport | [`CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W`](https://stellar.expert/explorer/testnet/contract/CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W) |
| Cover pool | [`CA2RTGJ4OCILALUAE65CJXN7Y7BWLSAO4M2URZAIUSA5JVML4KFP25FG`](https://stellar.expert/explorer/testnet/contract/CA2RTGJ4OCILALUAE65CJXN7Y7BWLSAO4M2URZAIUSA5JVML4KFP25FG) |
<!-- /numbers -->

## On the live site

- **The passport keeps itself up to date.** After each sync of the explorer, the service asks the passport to read the
  financed invoices whose state changed or whose due date has passed, a few each run, and pays those fees from its
  testnet key. Load-test invoices are left out. Anyone else may make the same calls.
- **Every financed invoice shows its record.** In the [explorer](https://pledge.prashantthakur.dev/explorer), an invoice
  that has been financed shows what the passport has counted for its buyer and its seller, the transaction of the last
  reading, and what cover on it would cost now.
- **Anyone can check a party.** The explorer looks up a buyer by GSTIN, account or reference, and a seller by account.
  A GSTIN is hashed in the browser with the register's salt, as the register stores it, so only the hash reaches the
  service.
- **Anyone can work out a premium.** The [market page](https://pledge.prashantthakur.dev/market#price) runs the pool's
  sums in front of the reader, in the same whole units as the contract: the rate from the record, kept between the
  floor and the ceiling, the share of what is owed that is covered, and the premium rounded up. It starts at the
  recorded run's numbers, and `apps/web/test/cover-math.test.ts` checks that it gives that run's rate, cover and premium.
- **Buyers see their own record.** On the [buyer desk](https://pledge.prashantthakur.dev/buyer), a buyer sees what the
  passport has counted on the financed invoices that name them, and the rate the pool would charge their suppliers'
  financiers because of it.
- **Developers read it from their own contracts.** The [build page](https://pledge.prashantthakur.dev/build#record)
  shows the one function to declare, `history`, and the check the underwriting program makes with it.
- **Financiers insure and claim from their desk.** On the [financier desk](https://pledge.prashantthakur.dev/factor),
  each open USDC invoice a visitor holds offers cover at the pool's quote, and once the due date and the wait have passed,
  a claim. A button marked MOCK asks the demo seller for an invoice due in three minutes, so the whole cycle fits in one
  visit. The browser test `apps/web/e2e/cover.spec.ts` runs it on testnet with a passkey account: take, insure, wait,
  claim, then check the explorer.
- **Visitors underwrite too.** The same desk lets a visitor put test USDC into the pool, see what their share is worth
  and what is set aside for open cover, and take out the free part.
- **The underwriting program reads it too.** `pnpm agent` reads the buyer's record from the passport for free before it
  decides, and turns the invoice down when more than a quarter of the buyer's financed invoices were seen overdue or
  disputed. Its memo says which it found.
- **The project funded the pool.** Its deposit is on the [evidence page](https://pledge.prashantthakur.dev/evidence#contracts);
  that depositor's key was not kept.

## Limits

- **A record can be built on purpose.** A buyer and a seller who work together can finance and pay small invoices to
  earn a good record cheaply, then default on a large one. The floor on the rate and the cap on what the pool sets
  aside limit what that buys them; weighting the record by amount and by how many different sellers and financiers took
  part would limit it further. That weighting is not built.
- **The record covers only invoices financed through the register.** A buyer's payments elsewhere do not count.
- **The testnet pool waits one minute** after the due date before a claim, so that the cycle runs in one sitting. A real
  pool would wait about 30 days.
- **The service's readings are ten minutes apart.** An invoice paid in the last minutes before its due date may be read
  after it, and is then counted as "paid, time unknown", not as paid on time. Anyone can call the passport sooner.
- **Every invoice in the run is signed with a TEST key.** The passport counts them, so a reader can leave them out.
- **The cover pool is not insurance in law.** Selling cover to the public needs a licence in most countries. On testnet
  it shows the mechanism: a claim, a takeover and a recovery in one contract, priced from a record nobody can edit.
- Neither contract is audited.
