# Evaluation

Every number between markers on this page is written by `pnpm readme:numbers` from the files in
[`eval/results`](../eval/results). CI fails when a document and its result file differ.

## Does it stop fraud, and whom does it stop by mistake?

### Data

The requests are built on real invoices: the NF-e files of Brazil's federal transparency portal, which list invoices
issued to the federal government.

<!-- numbers:dataset -->
| Month | Invoices | Companies | Used in the test | Total value |
| --- | --- | --- | --- | --- |
| 2024-01 | 124,759 | 20,026 | 124,648 | R$ 4.50 billion |
| 2024-02 | 62,771 | 15,433 | 62,724 | R$ 2.38 billion |
<!-- /numbers -->

Issuer numbers are pseudonymised before anything enters this repository. The method keeps each access key's structure
and check digit valid, so that the contract's parser can be tested on it. [`eval/data/fetch_nfe.py`](../eval/data) downloads
and converts the files. The test leaves out invoices with a zero amount.

### Method

1. Every invoice is offered for financing once by its seller. Those are the honest requests.
2. A fixed random seed picks invoices for nine kinds of fraud and adds one request for each.
3. Ten lenders receive the requests in date order.
4. The same stream goes through every method. PLEDGE's answers come from the compiled contract, not from a model of it.
5. Settings of the other methods were chosen on January. February was only scored. PLEDGE has no settings.

The other methods are models of two kinds of existing register:

- **Company lien search.** It shows that another financier has a claim on the seller, not on which invoice. The lender
  declines when such a claim exists.
- **Fingerprint register.** Lenders share a hash of each invoice. One variant matches seller and number, one also stops
  invoices between the same two companies with nearly the same amount and date, and one needs all five fields to match.

PLEDGE runs twice: once with the document number alone, as for Brazil, and once with a signed document, as for India.

### February, not used for any choice

<!-- numbers:fraud -->
78,724 requests: 60,724 honest ones from February 2024 and 2,000 of each fraud.

|  | Company lien search | Fingerprint of similar invoices | Shared list of sellers and numbers | PLEDGE, document number | PLEDGE, signed |
| --- | --- | --- | --- | --- | --- |
| **Honest requests stopped** | **79.8%** | **15.1%** | **0%** | **0%** | **0%** |
| **All fraud caught** | **97.3%** | **62.2%** | **33.3%** | **43.4%** | **77.8%** |
| Same invoice sold twice | 100% | 100% | 100% | 100% | 100% |
| Sold again after a part payment | 100% | 100% | 100% | 100% | 100% |
| Resold with a higher amount | 100% | 100% | 100% | 100% | 100% |
| Amount raised before the first sale | 81.2% | 6.3% | 0% | 0% | 100% |
| Copy with a changed number | 100% | 100% | 0% | 0% | 100% |
| Forged, invalid number | 98.5% | 18% | 0% | 90.9% | 100% |
| Forged, valid number | 98.6% | 16.6% | 0% | 0% | 100% |
| Same sale, second genuine invoice | 100% | 100% | 0% | 0% | 0% |
| Fake sale, genuine papers | 97.8% | 18.6% | 0% | 0% | 0% |
<!-- /numbers -->

<!-- numbers:exact -->
An exact fingerprint of seller, buyer, number, date and amount caught 22.2% of the fraud. It stopped 0 honest requests.
<!-- /numbers -->

<!-- numbers:interval -->
No honest request was stopped in 60,724. With 95% confidence the true rate is below 0.01%.
<!-- /numbers -->

### Where PLEDGE is weak

<!-- numbers:weak -->
- With a signed invoice, PLEDGE missed 4,000 of 18,000 frauds. All of them were second genuine invoices for one sale, or sales that never happened, with genuine papers.
- Warning about similar invoices raises the share caught from 77.8% to 88.9%, but the warning also appears on 9.4% of honest requests. The site shows the warning to financiers. The contract does not act on it.
- Without a government signature, as in Brazil, PLEDGE alone caught 43.4%. The simpler fingerprint of similar invoices caught 62.2%, and stopped 15.1% of honest requests. With the warning, PLEDGE refused or flagged 65.7% of the fraud and refused no honest request; it flagged 9.4% of them for a second look. That is the setup to use in Brazil, if financiers act on the warning.
- The company lien search caught more fraud than any other method. It also stopped 79.8% of honest requests.
<!-- /numbers -->

### What this test does not show

- **The signed documents are simulated.** Brazil does not put a signature in the access key, and no open data set of
  signed Indian invoices exists. The same real trades were therefore written as Indian invoices and signed with a TEST key.
- **The fraud is injected.** Nobody publishes labelled cases of double financing. The mix of fraud kinds is our choice,
  so the total depends on it. The rows for each kind do not.
- **The other methods are models.** They believe the document they are shown. A service that also asks the tax office
  about each document would stop the forged and altered ones.
- **"Forged" means that the government never signed it.** A seller who reports a sale that never happened gets a genuine
  signature. Those cases are in the row "Fake sale, genuine papers", and PLEDGE caught none of them.
- **Everyone takes part.** The test assumes that all ten lenders use the same register. A lender outside it is not protected.

### January, used to choose the settings

<!-- numbers:fraud_january -->
140,648 requests, 122,648 of them honest.

|  | Company lien search | Fingerprint of similar invoices | Shared list of sellers and numbers | PLEDGE, document number | PLEDGE, signed |
| --- | --- | --- | --- | --- | --- |
| **Honest requests stopped** | **86.7%** | **18.7%** | **0%** | **0%** | **0%** |
| **All fraud caught** | **98.3%** | **63.1%** | **33.3%** | **43.4%** | **77.8%** |
| Same invoice sold twice | 100% | 100% | 100% | 100% | 100% |
| Sold again after a part payment | 100% | 100% | 100% | 100% | 100% |
| Resold with a higher amount | 100% | 100% | 100% | 100% | 100% |
| Amount raised before the first sale | 87.5% | 8.7% | 0% | 0% | 100% |
| Copy with a changed number | 100% | 100% | 0% | 0% | 100% |
| Forged, invalid number | 98.8% | 19.9% | 0% | 90.2% | 100% |
| Forged, valid number | 98.7% | 18.6% | 0% | 0% | 100% |
| Same sale, second genuine invoice | 100% | 100% | 0% | 0% | 0% |
| Fake sale, genuine papers | 99.3% | 20.8% | 0% | 0% | 0% |
<!-- /numbers -->

Repeat it: `eval/fraud/run.sh`, or `eval/fraud/run.sh --smoke` for 1,000 invoices. It needs Python 3, Rust and stellar-cli.

## Does testnet decide the same way?

<!-- numbers:sample -->
2,000 requests from 954 companies were sent to testnet: 1,349 were financed and 651 refused. 2,000 decisions matched the local run and 0 differed. Requests lost to network errors: 0 groups.
<!-- /numbers -->

The sample holds every kind of fraud in both document forms and honest requests of all sizes. Advances were cut to
0.0001 USDC, because the decision does not depend on the amount moved. Every decision and its transaction are in
[`testnet_sample.csv`](../eval/results/testnet_sample.csv).

## Does it stay correct under load?

<!-- numbers:soak -->
1,000 full cycles by 75 accounts in 25 minutes: 5,594 transactions and 5,560 calls that the contract had to refuse. The record was compared with the expected one 11,154 times. Broken invariants: 0. Cycles cut short by network errors: 0.
<!-- /numbers -->

Each cycle registers an invoice with one of three kinds of proof, offers it, finances it, sometimes sells or disputes the
position, and ends in payment or release. Along the way it attempts inflated advances, second sales and payments on closed
invoices. At the end, the test accounts held exactly the USDC that they started with, and the registry held none. All
transactions are in [`soak_transactions.csv`](../eval/results/soak_transactions.csv). This run used
[a second register](https://stellar.expert/explorer/testnet/contract/CDVA4LA6VIJEMQF2DLPLTSZQGFMLBIXXBDHOMJH7SQF6WE6GM7X3RABV) with the code of version 3, so that a thousand test
invoices do not bury what visitors do on the public one.

It is the third run. The second, on version 1 and on the public register, also broke no rule ([`soak_run2.json`](../eval/results/soak_run2.json)). The first reported one fault: a payment on a settled invoice seemed to be accepted. It was a
question to the server, not a transaction. The ledger showed that the invoice had been paid exactly once and that the
contract refuses another payment. The script had not recorded which ledger the server answered from, so the cause could not
be proven. It now records the ledger and repeats any answer from before the last change. That first
result is kept in [`soak_run1.json`](../eval/results/soak_run1.json).

## Twenty lenders at once

A list that only answers questions fails here: twenty lenders ask, all twenty hear "it is free", and all twenty pay. So we did that on
testnet. Twenty accounts asked the register about one invoice, and every one was told that it could have it. Each signed a payment. The
script waited for a ledger to close and then sent them all. The table shows how many seconds that took. Where it names two ledgers, some
of the refusals came one ledger after the winner.

<!-- numbers:race -->
| Race | Sent within | Ledgers | Paid | Refused | The payment that won |
| --- | --- | --- | --- | --- | --- |
| 1 | 1.0 s | 6,420,886 | 1 | 19 | [46529e53](https://stellar.expert/explorer/testnet/tx/46529e531f9740e6d7869cc2756186fd2a141d861a801ce0318b4573e1ca3af4) |
| 2 | 3.4 s | 6,420,894 and 6,420,895 | 1 | 19 | [1cbad2a6](https://stellar.expert/explorer/testnet/tx/1cbad2a60bb19560766deb2e69f5352bad76dd15b1dbc749913a251f8c6c8cb9) |
| 3 | 4.5 s | 6,420,904 and 6,420,905 | 1 | 19 | [dbb92d7c](https://stellar.expert/explorer/testnet/tx/dbb92d7cfce890f90f6d390c280794b60f5bcaef7ec2581f62c37788dea79d30) |
| 4 | 6.4 s | 6,420,914 and 6,420,915 | 1 | 19 | [e2f3996d](https://stellar.expert/explorer/testnet/tx/e2f3996d599e45f9c2a08e2078a5ab52a3088dd59c08e7eaaeec38521470a391) |
| 5 | 6.5 s | 6,420,923 and 6,420,924 | 1 | 19 | [c3e1498f](https://stellar.expert/explorer/testnet/tx/c3e1498f47faa1c847cd02d14c7d240389a29739788fbc475b48d37a6317df19) |

Together the lenders offered 90.55 USDC, and the seller got 4.53. A refused lender paid only the network fee, at most 0.0011 XLM.
<!-- /numbers -->

The script compares every balance before and after. Each refusal had the reason `AlreadyPledged`, and only the winner's money moved. The
invoices are synthetic and carry a TEST key. Every payment and its place in the ledger is in [`race.json`](../eval/results/race.json).
While we wrote the script it held ten more races, and all ten ended the same way: one paid, nineteen refused. Two of those runs stopped before
their last race. In one, the account that plays the buyer had run out of money. In the other, a lender heard "no" before the start, and the
script had not kept the reason. It does now.

## How long does it take?

<!-- numbers:latency -->
| Step | p50 | p95 |
| --- | --- | --- |
| Register the invoice | 8.4 s | 13.6 s |
| Offer it | 8.4 s | 13.6 s |
| Finance it | 8.6 s | 13.9 s |
| All three | 30.1 s | 31.1 s |

200 runs on testnet, 8 at a time, 0 failed.
<!-- /numbers -->

A run starts with a signed document and ends when the advance is confirmed. It goes through the same service and fee
sponsor that the site uses. Linking the tax number to the account happens once per seller and is not counted. Each step waits for its own ledger, and a ledger closes about every five seconds.

## What does it cost?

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

![Share of one transaction's instruction limit used by each operation, with its fee](images/charts/operation-costs.svg)

## Measured

Every measurement in one table, with the version of the register it ran on and the command that repeats it. The testnet rows
were made with this project's keys, which stay private. Each script also runs on your own network: start `pnpm demo`, then use
the `local` command shown.

<!-- numbers:measured -->
| What | Result | Ran on | Repeat it |
| --- | --- | --- | --- |
| Check one RSA-2048 signature on testnet | 8.26% of the instruction limit | testnet, a benchmark contract | `node eval/bench_rs256.ts testnet` |
| Register a signed invoice | 8.65% of the limit, 0.059 XLM | testnet, version 2 | `node eval/costs.ts local` |
| Finance an invoice | 0.55% of the limit, 0.007 XLM | testnet, version 2 | `node eval/costs.ts local` |
| From a pasted QR code to a financed invoice, for a linked seller with sponsored fees | p50 30.1 s, p95 31.1 s over 200 runs | testnet, version 1 | `node eval/latency.ts local 20` |
| Full cycles on testnet | 1,000 cycles, 5,594 transactions, 0 broken invariants | testnet, version 3 | `node eval/soak.ts local 100 10` |
| Fraud decisions repeated on testnet | 2,000 of 2,000 the same as in the local run | testnet, version 3 | `node eval/testnet_sample.ts local 200`, after the fraud test |
| Real Brazilian access keys through the contract’s parser | 124,759 keys, 0 wrong answers | the contract’s parser, on this machine | `pnpm test:keys` |
| Paid checks by a program (x402) | 25 of 25 payments on the ledger, p50 8.6 s | testnet, version 2 | `node eval/x402_check.ts` |
| Explorer index against the chain | 506 random operations, 0 differences | a local network | `node eval/indexer_check.ts local 500` |
| One invoice sold to two copies of a lending app | without the register they paid 7.326 USDC, with it 3.663 USDC; the refused sale moved 0 USDC | testnet, version 2 | `node eval/two_lenders.ts testnet` |
| 20 lenders send money for one invoice within 7 seconds | 5 races: 5 payments accepted, 95 refused; 0 balances were wrong | testnet, version 2 | `node eval/race.ts testnet` |
| Notes and the vault on testnet | 13 steps, 0 refusals that moved money; one vault share went from 1.0000 to 1.0444 USDC | testnet, version 2 | `node eval/notes_vault_check.ts testnet` |
| A buyer confirms an invoice with an ML-DSA-44 signature on testnet | 3,122,163 instructions, 0.8% of the limit | testnet, version 1 | `node eval/accounts_check.ts testnet` |
| An agent account with a daily limit pays for a check over x402 | HTTP 200; 3 calls outside its rules refused | testnet, version 1 | `node eval/accounts_check.ts testnet` |
| Register an invoice by a zero-knowledge proof | 28.6% of the limit, 0.016 XLM; 10.6 s to make the first proof in a browser | testnet, a register of its own | `node eval/private_check.ts testnet` |
| Euro price that several oracles agree on | 3 sources, 0.08% apart; with a MOCK source at twice the price: no price | testnet | `node eval/price_guard_check.ts testnet` |
| The tests notice when a contract is wrong | 1,668 of 1,668 small bugs, put in one at a time | this machine | `node eval/mutants.ts` |
| Live pages, Lighthouse | accessibility 100, performance 95 or better | the live site | `node eval/lighthouse.ts <url>` |
<!-- /numbers -->

## Tests

<!-- numbers:checks -->
298 contract tests, 415 tests of the packages and services, and 130 browser tests. 97.13% of the contract’s lines are covered. 10,000 random operation sequences broke no invariant. The fuzzer found no crash in 11,335 runs of contract operations, 14,715 of whole documents and 2,488,560 of the parsers alone. We also broke the contracts on purpose, 1,668 times, one small bug at a time. The tests noticed every bug.
<!-- /numbers -->

Repeat it: `node eval/checks.ts`.

### Would the tests notice a bug?

Coverage says that a line ran, not that anyone looked at the answer. So we break the contracts on purpose and see whether a test
fails.

<!-- numbers:mutants -->
1,668 small bugs were put into the contracts, one at a time: a comparison turned around, a step left out, a sum made a product. The tests noticed every one. A bug that makes the code run without end counts as noticed.

| Contract | Bugs put in | Noticed |
| --- | --- | --- |
| `pledge-kit` | 108 | 108 |
| `pledge-local-pay` | 40 | 40 |
| `agent-account` | 45 | 45 |
| `pq-account` | 9 | 9 |
| `pledge-crypto` | 274 | 274 |
| `pledge-registry` | 388 | 388 |
| `pledge-passport` | 78 | 78 |
| `pledge-cover` | 268 | 268 |
| `pledge-vault` | 219 | 219 |
| `pledge-note` | 53 | 53 |
| `pledge-notes` | 9 | 9 |
| `price-guard` | 93 | 93 |
| `example-lender` | 84 | 84 |

Another 17 changes are not in the table, because the changed code does the same thing and no test could tell:

- Taking nothing from an allowance stores it again unchanged.
- The two halves of a byte share no bit, so OR and XOR give the same byte.
- Two characters outside the alphabet at the end cancel out here, but leave spare bits, which are refused with the same error.
- A number that starts with a point has no whole digits, and is refused with the same error a few lines later.
- A signature equal to the modulus is zero modulo it, and zero never matches an encoded hash.
- The shifted limb and the bit carried into it share no bit.
- Skipping this subtraction leaves a number with the same remainder, and the last product reduces it.
- The proposal that ran is deleted in the same call, so it cannot run again whether or not its own number is allowed.
- The step is recorded only if it changes what was seen, and a step seen before changes nothing.
<!-- /numbers -->

Repeat it: `node eval/mutants.ts`. It takes about two hours and needs cargo-mutants.
