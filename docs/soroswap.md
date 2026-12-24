# Notes on Soroswap, and paying in local money

Two additions use Soroswap, an exchange that runs as contracts on Stellar. The first lets receivable notes trade
against USDC in a Soroswap pool. The second lets a buyer pay an invoice with tokens in their own currency. Neither
changes the register. Both run on testnet only.

## Trading notes

A note is a token for one financed invoice. It follows SEP-41, so a Soroswap pair takes it like any other token. No new
contract is needed. [Notes and the vault](notes-and-vault.md) explains notes.

The run on testnet:

1. Financier A finances an invoice in the register and pays the seller.
2. Financier A issues notes for it. The note contract now owns the invoice, so the buyer's payment will go there.
3. Financier A opens a note/USDC pair through the Soroswap router and adds most of the notes and some USDC. The ratio of
   the two sets the starting price. We chose 0.96 USDC a note.
4. A second wallet buys notes through the router. It names the exact number of notes and the most USDC it will pay.
5. Financier A takes its liquidity out of the pool.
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
| Financier A finances an invoice of 1350 rupees and pays the seller 11.99 USDC | `PLEDGED` | 0.0021 | [50e301b1](https://stellar.expert/explorer/testnet/tx/50e301b17f4863d24cfc7ecd1cffd45cf494a8c1ba0b9a111d5ce2c97ed6fc03) |
| Financier A turns it into 14.98 notes; the note contract now owns the invoice | `ISSUED` | 0.0384 | [715bef12](https://stellar.expert/explorer/testnet/tx/715bef120ae3bed2f357be283e2d9a67578711c47b02583f4b4ef81989a07abd) |
| Financier A opens a note/USDC pair on Soroswap with 11.99 notes and 11.51 USDC | `POOL OPENED` | 0.1340 | [723caec1](https://stellar.expert/explorer/testnet/tx/723caec1e06438c9631cc390d7158ff61568ead007d25896265d30c3f3979fca) |
| A second wallet buys 0.20 notes through the Soroswap router for 0.1958452 USDC | `BOUGHT` | 0.0079 | [b21f5f3e](https://stellar.expert/explorer/testnet/tx/b21f5f3e288aad26d4f4f9260a494ef0327ddbb637e3579157679fa0b02f123a) |
| Financier A withdraws the pool: 11.79 notes and 11.70 USDC | `POOL CLOSED` | 0.0021 | [27d10961](https://stellar.expert/explorer/testnet/tx/27d1096112a6d5c50287517b29f8c129df71eb6346340a5cd53dc66180b516cf) |
| The buyer pays 14.98 USDC through the register, which sends it to the note | `PAID` | 0.0107 | [ea4c2830](https://stellar.expert/explorer/testnet/tx/ea4c2830d9f49380c484922461e5886a74395e22c182bb58bf1eea4371371674) |
| The second wallet redeems 0.2000000 notes for 0.2000000 USDC | `REDEEMED` | 0.0011 | [25b3d45d](https://stellar.expert/explorer/testnet/tx/25b3d45daa07eb3f6363bbac213dfc015e6a15f48c157be2688f6ad4f4819972) |
| Financier A redeems 14.7848996 notes for 14.7848996 USDC | `REDEEMED` | 0.0011 | [8b00070f](https://stellar.expert/explorer/testnet/tx/8b00070f5739c3aecfd460ff7c5d701eeab3f1a5d4ffac126427b0fb6ae6140f) |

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
| Financier B finances an invoice of 90 rupees and pays the seller 0.80 USDC | `PLEDGED` | 0.0021 | [39d008bc](https://stellar.expert/explorer/testnet/tx/39d008bc2654e207e0ba7e61de989fcd94048ddd870712c7321bd0596b835d06) |
| Financier B opens a Soroswap pair of INRTMOCK and USDC with 1351.35 INRTMOCK and 15.00 USDC | `POOL OPENED` | 0.1242 | [c5340a92](https://stellar.expert/explorer/testnet/tx/c5340a926cbb0621cffd0b07c5eba0a75c3882f7b4230f6cc40e3c18be1e79ef) |
| The payer allows 96.7118197 INRTMOCK, one smallest unit less than the swap needs | `MaxInExceeded` | 0.0022 | [7723d646](https://stellar.expert/explorer/testnet/tx/7723d646c668c4a741f0105c46f5b5a984a8e7e73faa1e44863f1994b5d18bdb) |
| The payer tries to pay an invoice that nobody financed; the register refuses | `NothingOwed` | 0.0022 | [c497ca8e](https://stellar.expert/explorer/testnet/tx/c497ca8e7b4b88c72d9a5217d49b8e05fd8455059f935ef87cb58caffe58d973) |
| The payer spends 96.7118198 INRTMOCK; in the same transaction Financier B receives 1.00 USDC | `PAID` | 0.0124 | [7d7dbe77](https://stellar.expert/explorer/testnet/tx/7d7dbe77db74796bc39afc2ce4111d7ef9eacf54981cba8c41f8f5a0166d8459) |
| Financier B withdraws the pool: 1448.06 INRTMOCK and 14.00 USDC | `POOL CLOSED` | 0.0022 | [36f89ef6](https://stellar.expert/explorer/testnet/tx/36f89ef67aa26ffca308e8ab033d60590cc6b403d6231e3f4aba23176d8c7542) |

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
| Note of the traded invoice | [`CBFFTVCEM3KTRDFTMVYR6XNY3QJGW5Z34LQ4DM4246MPPVXUZHWFI6XW`](https://stellar.expert/explorer/testnet/contract/CBFFTVCEM3KTRDFTMVYR6XNY3QJGW5Z34LQ4DM4246MPPVXUZHWFI6XW) |
| Note/USDC pair | [`CC56ZW5D4QR6J2ASY4XQDHBRZ3BUBY43M53LNXDYQRQND6OCWLBWVV5X`](https://stellar.expert/explorer/testnet/contract/CC56ZW5D4QR6J2ASY4XQDHBRZ3BUBY43M53LNXDYQRQND6OCWLBWVV5X) |
| Local-currency payment (local-pay) | [`CAK5YZK5UTJG3RHL2BLXZTHXUTJCEVKIMAIUTQP2M2QNSW3DA3BFFMFT`](https://stellar.expert/explorer/testnet/contract/CAK5YZK5UTJG3RHL2BLXZTHXUTJCEVKIMAIUTQP2M2QNSW3DA3BFFMFT) |
| INRTMOCK (MOCK rupee token) | [`CBRIFWVPS2HW2AENBBEHVA5SIXROMKF2W2NSSGDS3YCIS24CDBCSRV6K`](https://stellar.expert/explorer/testnet/contract/CBRIFWVPS2HW2AENBBEHVA5SIXROMKF2W2NSSGDS3YCIS24CDBCSRV6K) |
| INRTMOCK/USDC pair | [`CDFAXFSSLJN7NXHEMIFQU2ZYNVD4HN6ULWEDN27G722CWZOVEZMQPO47`](https://stellar.expert/explorer/testnet/contract/CDFAXFSSLJN7NXHEMIFQU2ZYNVD4HN6ULWEDN27G722CWZOVEZMQPO47) |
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
  old price until someone trades. The liquidity provider loses the difference. In the run, Financier A withdrew first.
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
