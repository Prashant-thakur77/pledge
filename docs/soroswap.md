# Notes on Soroswap, and paying in local money

Two additions use Soroswap, an exchange that runs as contracts on Stellar. The first lets receivable notes trade
against USDC in a Soroswap pool. The second lets a buyer pay an invoice with tokens in their own currency. Neither
changes the register. Both run on testnet only.

## Trading notes

A note is a token for one financed invoice. It follows SEP-41, so a Soroswap pair takes it like any other token. No new
contract is needed. [Notes and the vault](notes-and-vault.md) explains notes.

The run on testnet:

1. Factor A finances an invoice in the register and pays the seller.
2. Factor A issues notes for it. The note contract now owns the invoice, so the buyer's payment will go there.
3. Factor A opens a note/USDC pair through the Soroswap router and adds most of the notes and some USDC. The ratio of
   the two sets the starting price. We chose 0.96 USDC a note.
4. A second wallet buys notes through the router. It names the exact number of notes and the most USDC it will pay.
5. Factor A takes its liquidity out of the pool.
6. The buyer of the invoice pays through the register. The money goes to the note.
7. Both holders redeem their notes. Each gets the same share per note.

### What the price means

One note repays 1 USDC if the buyer pays in full. A note bought for less than 1 USDC earns the difference. The result
file turns the price into a yield with one formula:

```
yield = (1 / price - 1) * 365 / days to due
```

This is a simple annual rate. It assumes the buyer pays in full on the due date. In the run the buyer paid minutes later,
so nobody earned this yield over time. It is what the price stands for.

### On testnet

<!-- numbers:note_market -->
| Step | Result | Fee (XLM) | Transaction |
| --- | --- | --- | --- |
| Factor A finances an invoice of 1350 rupees and pays the seller 11.99 USDC | `PLEDGED` | 0.0055 | [78f51ee4](https://stellar.expert/explorer/testnet/tx/78f51ee46500109653a3b5c19a1fdb1ef24bf3d85e975a188e317c9717e37a6b) |
| Factor A turns it into 14.98 notes; the note contract now owns the invoice | `ISSUED` | 0.2100 | [0df3daf3](https://stellar.expert/explorer/testnet/tx/0df3daf36b3b60bceabd8ab26091b2f0508d88488663d385b0e103c4bee39ede) |
| Factor A opens a note/USDC pair on Soroswap with 11.99 notes and 11.51 USDC | `POOL OPENED` | 0.7392 | [e39e0068](https://stellar.expert/explorer/testnet/tx/e39e00681454c82693050bf21a86d13b2315fc806b985a26a0faa39c5c441b95) |
| A second wallet buys 0.20 notes through the Soroswap router for 0.1958452 USDC | `BOUGHT` | 0.0366 | [e1036668](https://stellar.expert/explorer/testnet/tx/e1036668ee238de853811131535b7cbe666a7c23b1f77713aede17b03cb12661) |
| Factor A withdraws the pool: 11.79 notes and 11.70 USDC | `POOL CLOSED` | 0.0021 | [21dbf89a](https://stellar.expert/explorer/testnet/tx/21dbf89a0bc6447e48161fecb0010e2f8b49438d6929316b78638696e2ba8b06) |
| The buyer pays 14.98 USDC through the register, which sends it to the note | `PAID` | 0.0542 | [df1693c1](https://stellar.expert/explorer/testnet/tx/df1693c1eade49a6ac6a620215976f9a836c5aa355d0fef81f0313342e5496f5) |
| The second wallet redeems 0.2000000 notes for 0.2000000 USDC | `REDEEMED` | 0.0011 | [d8f25f61](https://stellar.expert/explorer/testnet/tx/d8f25f61cf418f61a689ade4c11d8c971a00dac345ed6f9d6116ae7e633bb4f4) |
| Factor A redeems 14.7848996 notes for 14.7848996 USDC | `REDEEMED` | 0.0011 | [aa7e83de](https://stellar.expert/explorer/testnet/tx/aa7e83deb6c53eecddad3e2b67a12f5dba490ab1444775b154b375a5fc6d285e) |

The second wallet paid 0.1958452 USDC for 0.2000000 notes: 0.979226 USDC a note, 2.077% below face. With 90 days to the due date, that price stands for a simple annual yield of 8.604%. The pool's own price before the trade was 0.96 (16.898% a year); the buyer paid 2.003% above it, and the trade moved it to 0.9929017. Buying half the pool would have cost 1.9257774 USDC a note.
<!-- /numbers -->

Every step, its ledger, fee and declared instructions, the pool's prices and the caveats are in
[`eval/results/note_market.json`](../eval/results/note_market.json).

## Paying an invoice in local money (MOCK)

`contracts/local-pay`.

A buyer in India owes USDC on a financed invoice but holds only rupee tokens. On testnet these are `INRTMOCK`, a MOCK
token that we issue. It is not a rupee, not backed and not redeemable.

The buyer calls `pay_local(payer, key, path, max_in, deadline)`. In one transaction the contract:

1. Asks the register what is still owed on the invoice.
2. Asks the Soroswap router how many local tokens that much USDC costs now. If it is more than `max_in`, it stops.
3. Takes `max_in` local tokens from the buyer.
4. Swaps through the router for exactly the USDC owed. This is an exact-output swap.
5. Sends back the local tokens the swap did not use.
6. Calls the register's `pay` as the payer. The register sends the USDC to whoever owns the invoice.

`path` runs from the local token to the token the invoice is paid in, for example `[INRTMOCK, USDC]`. `deadline` is
passed to the router, which refuses the swap after that time. `quote(key, path)` returns what paying would cost now.

The register's `pay` accepts any payer that signs. Here the payer is the contract itself. A contract signs for its own
calls, and it approves in advance the two transfers that other contracts make on its behalf: the router moving the
local tokens to the pool, and the register moving the USDC to the owner. The buyer signs once, for the call and for
moving `max_in` of their tokens. The buyer can lose at most `max_in`.

The contract checks nothing about the invoice. If nothing is owed, it does not swap, and the register refuses the
payment. If the register refuses for any reason, the whole transaction is undone, swap included.

Refusals and their codes:

| From | Code | Name | When |
|---|---|---|---|
| local-pay | 1 | NotFound | The register has no such invoice |
| local-pay | 2 | BadAmount | `max_in` is zero or negative |
| local-pay | 3 | BadPath | The path names fewer than two tokens |
| local-pay | 4 | MaxInExceeded | The swap would cost more than `max_in` |
| register | 16 | Disputed | The buyer disputes the invoice |
| register | 17 | NothingOwed | Not financed, or already paid, released or cancelled |
| register | 19 | Unsupported | The path ends in a token the invoice is not paid in |
| Soroswap router | 503 | DeadlineExpired | Later than `deadline` |

The event `paid_local` has the topics key and payer, and the data token in, amount spent, token out and amount paid.

### On testnet

The rate comes from a pool that we seeded ourselves, at the register's own testnet rupee rate. It is not a market rate.

<!-- numbers:local_pay -->
| Step | Result | Fee (XLM) | Transaction |
| --- | --- | --- | --- |
| Factor B finances an invoice of 90 rupees and pays the seller 0.80 USDC | `PLEDGED` | 0.0055 | [6b3f0b42](https://stellar.expert/explorer/testnet/tx/6b3f0b4212bef6bd6e0344a53baa402696ddc5f8671d19679c411a3a6364d8ea) |
| Factor B opens a Soroswap pair of INRTMOCK and USDC with 1351.35 INRTMOCK and 15.00 USDC | `POOL OPENED` | 0.6846 | [fcd26a7e](https://stellar.expert/explorer/testnet/tx/fcd26a7e45becd41fe379cb1eb62bbd88077d5b2839772e8f4b436f62b68bcb8) |
| The payer allows 96.7118197 INRTMOCK, one smallest unit less than the swap needs | `MaxInExceeded` | 0.0022 | [19677525](https://stellar.expert/explorer/testnet/tx/1967752505662b88773b08a798d2047bd986ee10058ab4c8c445de90de19cf08) |
| The payer tries to pay an invoice that nobody financed; the register refuses | `NothingOwed` | 0.0022 | [20bb466a](https://stellar.expert/explorer/testnet/tx/20bb466aa42c6a161bd74bf9e30978f96af2ff80036ec31a1845341001c3ec3d) |
| The payer spends 96.7118198 INRTMOCK; in the same transaction Factor B receives 1.00 USDC | `PAID` | 0.0559 | [7a620ab6](https://stellar.expert/explorer/testnet/tx/7a620ab6e416e2a5c5ce9f99296a732c4fcc82c0506f1e951c4f89cdde9e4ccf) |
| Factor B withdraws the pool: 1448.06 INRTMOCK and 14.00 USDC | `POOL CLOSED` | 0.0022 | [a01b2a57](https://stellar.expert/explorer/testnet/tx/a01b2a57803958cacd254ee1411bae5266f0c06f36bc7b28d76dcd09ad3af062) |

The invoice was for 90 rupees, 1.00 USDC at the register's rate of 90.0901 rupees to the dollar. The payer spent 96.7118198 INRTMOCK, 96.8086 to the dollar: 7.458% above the pool's starting rate. 0.9671181 of the 97.6789379 the payer allowed came back in the same transaction. Neither refusal moved any money.
<!-- /numbers -->

Both refusals were sent as real transactions so they have hashes. The script reads every balance the payment could
touch before and after each one and stops if anything changed. The details are in
[`eval/results/local_pay.json`](../eval/results/local_pay.json).

## Contracts

<!-- numbers:swap_contracts -->
| Contract | Address |
| --- | --- |
| Soroswap router | [`CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD`](https://stellar.expert/explorer/testnet/contract/CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD) |
| Soroswap factory | [`CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY`](https://stellar.expert/explorer/testnet/contract/CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY) |
| Note of the traded invoice | [`CCHVDRY53GECQU4AAXQQK6B2GGO5DGP6AG7MLTMGNIWYDUAGQNU7UNQJ`](https://stellar.expert/explorer/testnet/contract/CCHVDRY53GECQU4AAXQQK6B2GGO5DGP6AG7MLTMGNIWYDUAGQNU7UNQJ) |
| Note/USDC pair | [`CBSF5WIG5CMMWQL4DHFQ4A456NMDQY32ZUDMJ2NNFEX3ZFOKN5632HIH`](https://stellar.expert/explorer/testnet/contract/CBSF5WIG5CMMWQL4DHFQ4A456NMDQY32ZUDMJ2NNFEX3ZFOKN5632HIH) |
| Local-currency payment (local-pay) | [`CD6VGA76C4JBQ5FDAP6AQSW72MGGC6PEHNJFIMBAPPVOCBOSSMVFF7YY`](https://stellar.expert/explorer/testnet/contract/CD6VGA76C4JBQ5FDAP6AQSW72MGGC6PEHNJFIMBAPPVOCBOSSMVFF7YY) |
| INRTMOCK (MOCK rupee token) | [`CCQ6DQJW2IESMNCOO4QABDJD26SWMNY4N6QM4IPHFYD5DRVVVBUOIUBZ`](https://stellar.expert/explorer/testnet/contract/CCQ6DQJW2IESMNCOO4QABDJD26SWMNY4N6QM4IPHFYD5DRVVVBUOIUBZ) |
| INRTMOCK/USDC pair | [`CAA2HWEKXABFQPWQ4NJK7CASCUDSEOSUARUDEIRVBKKKETA3BRKWHREM`](https://stellar.expert/explorer/testnet/contract/CAA2HWEKXABFQPWQ4NJK7CASCUDSEOSUARUDEIRVBKKKETA3BRKWHREM) |
<!-- /numbers -->

The Soroswap router and factory are the ones Soroswap lists for testnet in
[testnet.contracts.json](https://github.com/soroswap/core/blob/main/public/testnet.contracts.json). The script checks
that the router names that factory before it trades.

## What is MOCK

- `INRTMOCK`. We issue it, with a new issuer on every run.
- Both pools. We create and fund them, and we choose their starting prices: 0.96 USDC a note, and the register's rupee
  rate for `INRTMOCK`.
- The rupee rate itself. On testnet the register converts rupees with a rate set by hand.
- The invoices. They are signed with a TEST key, not a government key.
- Every wallet in the runs is ours, including the one that buys notes.

## What this does not protect against

- **Notes are probably securities.** Selling claims on invoices to the public would likely need a licence in most
  places. This runs on testnet only and nothing here is an offer.
- **Thin pools are easy to move.** Anyone with a few tokens can push the price of a small pool. A note buyer pays what
  the pool says. A local payer is protected only by `max_in`: the payment fails if the swap costs more, but nothing
  checks that the rate is fair.
- **Slippage and price impact.** Every swap pays Soroswap's 0.3% fee, and taking a large share of a pool moves its price
  against the taker. The result files show both.
- **Front-running.** Someone who sees a payment waiting can trade first and make it dearer, up to `max_in`.
- **A pool left open after payment.** Once the buyer pays, a note redeems at 1 USDC, but the pool still sells it at its
  old price until someone trades. The liquidity provider loses the difference. In the run, Factor A withdrew first.
- **Locked notes.** Soroswap keeps a small amount of liquidity in every pair for ever. Those few units of notes are
  never redeemed, and their share of the payment stays in the note contract.
- **Credit risk.** If the buyer does not pay, note holders lose, whatever they paid for the notes.
- **The router.** local-pay trusts the router it was deployed with. It approves only the amount the router quoted, and
  the register must accept the payment or everything is undone.

## Running it

```sh
cargo test -p pledge-local-pay
```

The tests run local-pay against the real register code and a test exchange with the Soroswap router's interface and
arithmetic. Only the payer's signature is mocked. The contract's own approvals are checked for real.

To run the compiled contract on the compiled register:

```sh
stellar contract build
cargo test -p pledge-local-pay --test compiled -- --ignored --nocapture
```

To repeat the testnet runs, use the lines below. The script buys the test USDC it needs on the testnet exchange.
`usdc_bought_for_run` in each result file says how much.

```sh
node eval/soroswap_check.ts testnet          # both
node eval/soroswap_check.ts testnet market   # notes only
node eval/soroswap_check.ts testnet local    # local money only
```
