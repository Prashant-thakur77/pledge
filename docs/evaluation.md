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

|  | Company lien search | Shared list: seller and number | Fingerprint: similar invoices | PLEDGE, document number | PLEDGE, signed |
| --- | --- | --- | --- | --- | --- |
| **Honest requests stopped** | **79.8%** | **0%** | **15.1%** | **0%** | **0%** |
| **All fraud caught** | **97.3%** | **33.3%** | **62.2%** | **43.4%** | **77.8%** |
| Same invoice sold twice | 100% | 100% | 100% | 100% | 100% |
| Sold again after a part payment | 100% | 100% | 100% | 100% | 100% |
| Resold with a higher amount | 100% | 100% | 100% | 100% | 100% |
| Amount raised before the first sale | 81.2% | 0% | 6.3% | 0% | 100% |
| Copy with a changed number | 100% | 0% | 100% | 0% | 100% |
| Forged, invalid number | 98.5% | 0% | 18% | 90.9% | 100% |
| Forged, valid number | 98.6% | 0% | 16.6% | 0% | 100% |
| Same sale, second genuine invoice | 100% | 0% | 100% | 0% | 0% |
| Fake sale, genuine papers | 97.8% | 0% | 18.6% | 0% | 0% |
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

|  | Company lien search | Shared list: seller and number | Fingerprint: similar invoices | PLEDGE, document number | PLEDGE, signed |
| --- | --- | --- | --- | --- | --- |
| **Honest requests stopped** | **86.7%** | **0%** | **18.7%** | **0%** | **0%** |
| **All fraud caught** | **98.3%** | **33.3%** | **63.1%** | **43.4%** | **77.8%** |
| Same invoice sold twice | 100% | 100% | 100% | 100% | 100% |
| Sold again after a part payment | 100% | 100% | 100% | 100% | 100% |
| Resold with a higher amount | 100% | 100% | 100% | 100% | 100% |
| Amount raised before the first sale | 87.5% | 0% | 8.7% | 0% | 100% |
| Copy with a changed number | 100% | 0% | 100% | 0% | 100% |
| Forged, invalid number | 98.8% | 0% | 19.9% | 90.2% | 100% |
| Forged, valid number | 98.7% | 0% | 18.6% | 0% | 100% |
| Same sale, second genuine invoice | 100% | 0% | 100% | 0% | 0% |
| Fake sale, genuine papers | 99.3% | 0% | 20.8% | 0% | 0% |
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
1,000 full cycles by 75 accounts in 26 minutes: 5,594 transactions and 5,560 calls that the contract had to refuse. The record was compared with the expected one 11,154 times. Broken invariants: 0. Cycles cut short by network errors: 0.
<!-- /numbers -->

Each cycle registers an invoice with one of three kinds of proof, offers it, finances it, sometimes sells or disputes the
position, and ends in payment or release. Along the way it attempts inflated advances, second sales and payments on closed
invoices. At the end, the test accounts held exactly the USDC that they started with, and the registry held none. All
transactions are in [`soak_transactions.csv`](../eval/results/soak_transactions.csv). For one of them, a dispute decision in
cycle 505, the script lost the server's answer and found the change on the ledger. Its hash was added to the file afterwards.

An earlier run of the same length reported one fault: a payment on a settled invoice seemed to be accepted. It was a
question to the server, not a transaction. The ledger showed that the invoice had been paid exactly once and that the
contract refuses another payment. The script had not recorded which ledger the server answered from, so the cause could not
be proven. It now records the ledger, repeats any answer from before the last change, and was run again in full. The first
result is kept in [`soak_run1.json`](../eval/results/soak_run1.json).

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
| Full cycles on testnet | 1,000 cycles, 5,594 transactions, 0 broken invariants | testnet, version 1 | `node eval/soak.ts local 100 10` |
| Fraud decisions repeated on testnet | 2,000 of 2,000 the same as in the local run | testnet, version 1 | `node eval/testnet_sample.ts local 200`, after the fraud test |
| Real Brazilian access keys through the contract’s parser | 124,759 keys, 0 wrong answers | the contract’s parser, on this machine | `pnpm test:keys` |
| Paid checks by a program (x402) | 25 of 25 payments on the ledger, p50 8.6 s | testnet, version 2 | `node eval/x402_check.ts` |
| Explorer index against the chain | 506 random operations, 0 differences | a local network | `node eval/indexer_check.ts local 500` |
| One invoice sold to two copies of a lending app | without the register they paid 7.33 USDC, with it 3.66 USDC; the refused sale moved 0 USDC | testnet, version 2 | `node eval/two_lenders.ts testnet` |
| Notes and the vault on testnet | 13 steps, 0 refusals that moved money; one vault share went from 1.0000 to 1.0444 USDC | testnet, version 2 | `node eval/notes_vault_check.ts testnet` |
| A buyer confirms an invoice with an ML-DSA-44 signature on testnet | 3,122,163 instructions, 0.8% of the limit | testnet, version 1 | `node eval/accounts_check.ts testnet` |
| An agent account with a daily limit pays for a check over x402 | HTTP 200; 3 calls outside its rules refused | testnet, version 1 | `node eval/accounts_check.ts testnet` |
| Register an invoice by a zero-knowledge proof | 28.6% of the limit, 0.016 XLM; 10.6 s to make the first proof in a browser | testnet, a register of its own | `node eval/private_check.ts testnet` |
| Euro price that several oracles agree on | 3 sources, 0.08% apart; with a MOCK source at twice the price: no price | testnet | `node eval/price_guard_check.ts testnet` |
| Live pages, Lighthouse | accessibility 100, performance 98 or better | the live site | `node eval/lighthouse.ts <url>` |
<!-- /numbers -->

## Tests

<!-- numbers:checks -->
246 contract tests, 146 tests of the packages and services, and 45 browser tests. 96.8% of the contract’s lines are covered. 10,000 random operation sequences broke no invariant. The fuzzer found no crash in 10,385 runs of contract operations, 11,434 of whole documents and 2,324,389 of the parsers alone.
<!-- /numbers -->

Repeat it: `node eval/checks.ts`.
