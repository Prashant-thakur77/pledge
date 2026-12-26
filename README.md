<p align="center">
  <a href="https://pledge.prashantthakur.dev"><img src="docs/images/banner.png" alt="PLEDGE. One invoice, one financier. Lender A is paid, and lender B is refused the same invoice" width="100%"></a>
</p>

<h1 align="center">PLEDGE</h1>

<p align="center"><b>Stops the same invoice from being financed twice.</b><br>Made first for lenders abroad who finance exporters in India.</p>

<p align="center">
  <a href="https://github.com/Prashant-thakur77/pledge/actions/workflows/ci.yml"><img src="https://github.com/Prashant-thakur77/pledge/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://pledge.prashantthakur.dev"><img src="https://img.shields.io/badge/live-pledge.prashantthakur.dev-8e3a5c" alt="Live on testnet"></a>
  <a href="https://stellar.expert/explorer/testnet/contract/CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ"><img src="https://img.shields.io/badge/Stellar-testnet-211a16" alt="The register on Stellar testnet"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-62584d" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="https://pledge.prashantthakur.dev/twice"><b>Cheat two lenders yourself</b></a> ·
  <a href="https://youtu.be/cHXeju0BGuc"><b>Watch the film</b></a> (4:59) ·
  <a href="https://pledge.prashantthakur.dev/check"><b>Check a pile of invoices</b></a><br>
  <a href="#how-to-run">How to run</a> · <a href="#architecture">Architecture</a> · <a href="#check-our-claims">Check our claims</a> · <a href="#limits">Limits</a> · <a href="docs/integrate.md">Use it in your contract</a>
</p>

A lender in Singapore finances an invoice from an exporter in India. The next day the exporter can offer the same invoice to a
lender in New York. India's public registry hears of a sale after it happens, and the rule for its licensed platforms allows
[ten days](https://rbi.org.in/Scripts/NotificationUser.aspx?Id=12223&Mode=0).

PLEDGE is a shared invoice register, written as a smart contract on Stellar. One lender can take an invoice, once. Every later lender
who asks is refused. India's tax authority signs the invoices of most companies with more than Rs 5 crore of yearly sales. The contract
checks that signature itself, so it refuses a forged invoice or a raised amount too. A lender who pays in USDC takes the invoice and pays
the seller in one transaction. A lender who pays by bank takes the invoice first, and then pays.

It runs on testnet. No lender uses it yet.

**Try it now:** at [/twice](https://pledge.prashantthakur.dev/twice) you sell one invoice to two lending apps, first without the register and then
with it. It takes about a minute on testnet and needs no wallet.

[![One seller, one invoice, two lending apps. Without the register both apps pay. With it the second app is refused and keeps its money](docs/images/twice.png)](https://pledge.prashantthakur.dev/twice)

<!-- numbers:with_without -->
| Two copies of one lending app | App A | App B | Paid for one invoice |
| --- | --- | --- | --- |
| Checks the signature, keeps its own list | [paid 3.663 USDC](https://stellar.expert/explorer/testnet/tx/87d3584d765f88939a1feb00df4f55dd1115e6baf90c7b6e41cb74222611b856) | [paid 3.663 USDC](https://stellar.expert/explorer/testnet/tx/5d9a291e98471023edff9006b0febb5f648b434068e90acd3c4cc0b20b6b2482) | **7.326 USDC** |
| Also takes the invoice in the register | [paid 3.663 USDC](https://stellar.expert/explorer/testnet/tx/10408b266384526b9e7587a8257ae54e4c2930dc833b6f0cfbe061c4ee5721c4) | [refused, `AlreadyPledged`](https://stellar.expert/explorer/testnet/tx/4d5bb3607fb20f173381b1cad8edbc580ef3cfd75f1b68b253b3f3bfeb8510eb) | **3.663 USDC** |
<!-- /numbers -->

The apps are EXAMPLES, written for this project, and all four run the same code. All four read from the register that the
signature on the invoice is genuine. In the first row App A tells nobody that it bought the invoice, so App B cannot know. In
the second row each app also takes the invoice in the register before it pays. One setting switches that on, and it is the only one that differs.

## What it stops

<!-- numbers:glance -->
| Signed invoices, sent to the compiled contract | Refused |
| --- | --- |
| The same invoice sold a second time | **100%** of 2,000 |
| The amount raised before the first sale | **100%** of 2,000 |
| A forged invoice with a valid number: the government never signed it | **100%** of 2,000 |
| A sale that never happened, with genuine papers: PLEDGE cannot see it | **0%** of 2,000 |
| **Honest requests** | **0** of 60,724 |

The test had 9 kinds of fraud, 2,000 of each. PLEDGE stopped every case of 7 kinds and none of the other 2: a sale that never happened, and a second genuine invoice for one sale.
<!-- /numbers -->

The government signs what the seller reports. Its signature does not show that the buyer agreed, so ask the buyer before you
pay.

## What you can do with it

<table>
<tr>
<td width="50%"><a href="https://youtu.be/cHXeju0BGuc"><img src="docs/images/film.jpg" alt="The film: one invoice, sold twice, then refused"></a><br><b>Watch it happen.</b> The film shows one invoice sold twice, then refused.</td>
<td width="50%"><a href="https://pledge.prashantthakur.dev/#tamper"><img src="docs/images/tampered.jpg" alt="One character of a signed e-invoice was changed, and the contract refuses it"></a><br><b>Change one character</b> of the e-invoice that India's tax portal publishes as a sample. The contract refuses it.</td>
</tr>
<tr>
<td><a href="https://pledge.prashantthakur.dev/check"><img src="docs/images/pile.jpg" alt="Seven sample invoices checked: altered, already financed, twice in the pile"></a><br><b>Check a pile.</b> Your browser finds altered, financed and repeated invoices. The files stay with you.</td>
<td><a href="https://pledge.prashantthakur.dev/hide"><img src="docs/images/hidden.jpg" alt="The same invoice on paper and on the public ledger, where the customer and the number are hidden"></a><br><b>Hide your customer.</b> A zero-knowledge proof takes the place of the invoice, and it still cannot be sold twice.</td>
</tr>
</table>

## Where to look

| Question | Where to look | What is missing |
|---|---|---|
| Does it work? | Play [/twice](https://pledge.prashantthakur.dev/twice): your own sales and your own refusal are transactions that you can open. `pnpm verify` compares testnet with this repository | It runs on testnet, with [these parts simulated](#what-is-simulated) |
| What is new? | The contract checks a government's RSA-2048 signature itself ([`rs256.rs`](contracts/crypto/src/rs256.rs)), and the payment is what takes the invoice ([`lib.rs`](contracts/registry/src/lib.rs)) | A shared list is not new. [India's platforms have one](docs/market.md#shared-lists-exist) |
| Who needs it? | [Lenders abroad who finance exporters in India](https://pledge.prashantthakur.dev/market): seven were active from July to September 2026, by the regulator's count. One of them can [check its own pile](https://pledge.prashantthakur.dev/check) today, alone | Nobody outside this project uses it yet. A signed export invoice [does not name the buyer](docs/market.md#what-does-not-fit-yet), and a register needs [a second lender](docs/market.md#what-would-stop-it) |
| Is the code sound? | The product is one contract, [`contracts/registry`](contracts/registry/src/lib.rs); the other contracts are built around it. [Tests and what they found](#check-our-claims), [invariants](docs/invariants.md), [threat model](docs/threat-model.md) | No audit. This project holds every governing key on testnet |

## How to run

Nothing needs installing to try it: the [live site](https://pledge.prashantthakur.dev) runs every flow on testnet. One command
asks the register from any computer with Node, here about the invoice in the table at the top:

<!-- numbers:ask -->
```bash
npx https://pledge.prashantthakur.dev/pledge-sdk.tgz key:46bcaafdebfca0d5d3434091b8b2ff5199cf95a8d40cefce6e0d97d745a4338b --allow-test
```
<!-- /numbers -->

The answer says who may still lend on it: nobody, so the command ends with 1. It also says that a TEST key signed the invoice.

For the repository you need Node 22.18 or later and pnpm 12.

```bash
git clone https://github.com/Prashant-thakur77/pledge && cd pledge
pnpm install
pnpm start      # the site on http://localhost:3000, against the testnet contracts
```

| Command | What it does | Also needs |
|---|---|---|
| `pnpm verify` | Compares testnet with what this repository says | |
| `pnpm replay` | The [three offers](#one-invoice-offered-three-times) below, with new transactions on testnet | |
| `pnpm agent` | A program that buys checks and decides on loans. It makes its own test key and stops at its budget | |
| `pnpm demo` | Everything on a Stellar network of your own. The first start downloads about 1.6 GB | Docker |
| `pnpm lint && pnpm typecheck && pnpm test` | Lint and format, types, and the tests of the packages and services | |
| `pnpm test:e2e` | The whole journey in a browser | Docker, and once `pnpm -C apps/web exec playwright install chromium` |
| `cargo test --workspace` | Contract tests | Rust |
| `eval/fraud/run.sh --smoke` | The fraud test on 1,000 invoices | Rust, stellar-cli, Python 3 |

No setting is required. If port 3000 is taken, put `PORT=3100` in front of `pnpm start` or `pnpm demo`. After `pnpm demo`,
`docker rm -f pledge-local` removes its network. [`.env.example`](.env.example) lists the optional settings, and
[AGENTS.md](AGENTS.md) describes the repository.

## One invoice, offered three times

Each row is a transaction on testnet. The invoice is synthetic and signed with a TEST key.

![The testnet contract answers five steps: it registers an invoice, refuses twice the amount, pays the first financier and refuses the second](docs/images/replay.gif)

<!-- numbers:replay -->
| Step | The contract answers | Transaction |
| --- | --- | --- |
| Register the invoice with one changed character | `BadGovSignature` | [3855da77](https://stellar.expert/explorer/testnet/tx/3855da77c06f1d87304d6bec6299d117e521c5c4d98287b730447980cccce105) |
| Register the original invoice | `REGISTERED` | [79e637f0](https://stellar.expert/explorer/testnet/tx/79e637f0d72623f0227571d3af06dfad35feb264c24ee2da67a6aef33d452525) |
| Financier A asks for 15.83 USDC on an inflated amount | `AmountExceedsSigned` | [750ef0cc](https://stellar.expert/explorer/testnet/tx/750ef0cc4ee746a0301ecceac0f501e2137124737b4480622fe8163a9b1638dc) |
| Financier A locks the invoice and pays 7.97 USDC in one transaction | `PLEDGED` | [f9ef3758](https://stellar.expert/explorer/testnet/tx/f9ef37587e1ed8b879202a9ad807a044750aa916d33c39d9d814d62d56348ef3) |
| Financier B tries to finance the same invoice | `AlreadyPledged` | [c2f0aa93](https://stellar.expert/explorer/testnet/tx/c2f0aa93854f0916755206977be033e7a8e59eaef43969969799cdecf4cbe586) |
| The buyer pays 9.96 USDC, which goes to Financier A | `PAID` | [701c5844](https://stellar.expert/explorer/testnet/tx/701c5844cf9ce4c0c296e7547cfc46b707a4cb6b813e286291b64bc66fdff317) |
<!-- /numbers -->

## Why it matters

A lender who is handed an invoice has to know two things before paying: is it real, and has someone already bought it?

In India every factor must file what it buys in a central registry, and
[anyone may search it for a fee](docs/market.md#shared-lists-exist). But a filing comes after the sale. In 2019 a
committee of the country's central bank found that it took [about 30 days](https://rbi.org.in/Scripts/PublicationReportDetails.aspx?ID=924),
in which an invoice could be financed twice. Since 2022 the licensed platforms have
[ten days](https://rbi.org.in/Scripts/NotificationUser.aspx?Id=12223&Mode=0). Private services compare invoices too, for the lenders who sign
up to them, and one is offered [to banks worldwide](docs/market.md#shared-lists-exist). Banks in Singapore built [a registry against double financing](https://abs.org.sg/docs/library/tfr-faqs-12sep23.pdf), for the banks
that take part. Brazil makes registered invoices mandatory for credit in phases from mid-2027.

[The first users](docs/market.md#the-first-user) we have in mind are lenders abroad. On the platforms of GIFT City, India's international financial centre,
seven of them put in 93% of the money from July to September 2026. They sit in four countries, and the rules of those platforms [say nothing about an invoice that is financed twice](docs/market.md#what-does-not-fit-yet).

It has to be a shared ledger for two reasons. Lenders who compete with each other can all write to it, and nobody can
quietly change an entry. And in USDC the check moves the money: taking the invoice and paying the seller are one transaction, so no
second lender fits in between.

## Try it in one minute

On **[/twice](https://pledge.prashantthakur.dev/twice)** you are a dishonest seller. You sell an invoice to two lending apps that keep
their own lists, and both pay. Then you try it on the same two apps with the register switched on.

On **[/try](https://pledge.prashantthakur.dev/try)** you play all four parts with one button each:

1. The seller registers an invoice. The contract checks its signature.
2. Financier A pays the seller and gets the invoice, in one transaction.
3. Financier B offers money for the same invoice. The contract refuses.
4. The buyer pays, and the money goes to Financier A.

There is no wallet to install, and the fees are paid for you. To play one part at length, open the
[seller](https://pledge.prashantthakur.dev/seller), [financier](https://pledge.prashantthakur.dev/factor) or
[buyer](https://pledge.prashantthakur.dev/buyer) desk.

## How it works

![A seller registers an invoice, one financier locks it and pays, the buyer pays the owner](docs/images/how-it-works.png)

1. **Register.** The contract checks the document and stores its hash, amount and level of proof.
2. **Finance.** The seller offers the invoice. A financier takes it, and the advance reaches the seller in the same
   transaction. It cannot be more than a set share of the signed amount.
3. **Pay.** The buyer pays through the contract, which sends the money to whoever owns the invoice.

The contract never holds money, and it has no token. Once a seller has offered an invoice to another contract, that contract takes it
with one call before it pays. The call fails if the invoice is taken, unknown, disputed, too weakly proven, or worth less than the advance:

```rust
register.lock(&me, &key, &owner, &advance, &usdc, &3);
```

[A complete contract that does it](docs/integrate.md#from-a-soroban-contract) is about 70 lines long.

Not every country signs its invoices, so each record says how much the contract could prove:

| Level | Proof | Example |
|---|---|---|
| 3, government signed | The tax authority's RSA-2048 signature over seller, buyer, date and amount. An export invoice does not name the buyer abroad | Indian e-invoice |
| 2, valid document number | The number's structure and check digit, and that its issuer is this seller | Brazilian NF-e |
| 1, buyer confirmed | The buyer signs for the debt | Any country |
| 0, unverified | The seller's word. It counts towards the seller's public total | Last resort |

The government keys are the real ones. The contract on testnet holds the public keys that India's two government portals have
signed with since September 2024, [as they publish them](https://einvoice1.gst.gov.in/Others/Publickeys), the current ones
included. So it accepts the e-invoice that the portal publishes as a sample: a real key signed it. On the
home page you can [change one character of it](https://pledge.prashantthakur.dev/#tamper), or
[check a real Indian e-invoice of your own](https://pledge.prashantthakur.dev/#your-own), or
[a pile of them](https://pledge.prashantthakur.dev/check). Nothing is stored.

<details>
<summary>Every state of a record, and the call that leads to it</summary>

`Paid`, `Released` and `Cancelled` are final, and a used key can never be registered again
([invariant I7](docs/invariants.md)). A dispute that is not upheld, or that the arbiter leaves for 30 days, puts the
record back where it was.

```mermaid
stateDiagram-v2
    [*] --> Registered: register, evidence checked
    Registered --> Pledged: pledge or lock, advance paid at once
    Registered --> Cancelled: cancel, by the seller
    Pledged --> PartiallyPaid: pay, part
    Pledged --> Paid: pay, in full
    PartiallyPaid --> Paid: pay, the rest
    Pledged --> Released: release, settled elsewhere
    PartiallyPaid --> Released: release
    Registered --> Disputed: dispute, by the buyer
    Pledged --> Disputed: dispute
    PartiallyPaid --> Disputed: dispute
    Disputed --> Cancelled: resolve, upheld
    Paid --> [*]
    Released --> [*]
    Cancelled --> [*]
```

</details>

## Architecture

The product is one contract, the register. Everything else is built around it.

```mermaid
flowchart LR
    P[Seller, financier or buyer] --> S[Site and passkey wallet]
    S -->|signed call, or a proof made in the browser| F[Service: pays the fee]
    F --> R
    L[Lending app or any contract] -->|lock, then pay| R
    subgraph Stellar
        R[(Invoice register)]
        R -->|advance and payment| U[USDC and EURC]
        O[Exchange rates] --> R
        X[Vault, notes, cover, passport] --> R
    end
    R -->|events| I[Service: index and checks]
    I --> S
    A[A program with a budget] -->|pays for one check| I
```

| Layer | Built with | Folder |
|---|---|---|
| Contracts | Rust, Soroban SDK | [`contracts`](contracts) |
| Zero-knowledge proof | Noir, UltraHonk, checked with Stellar's BN254 functions | [`circuits`](circuits/private-invoice), [`packages/prover`](packages/prover) |
| Client library and wallet | TypeScript, Stellar SDK, passkeys | [`packages/sdk`](packages/sdk), [`packages/wallet`](packages/wallet) |
| Index, checks and fees | Hono on Cloudflare Workers, or Node on one machine | [`services/api`](services/api) |
| Site | Next.js and React, exported as static files | [`apps/web`](apps/web) |
| A program that buys checks | x402 payments, fixed rules | [`agents/underwriter`](agents/underwriter) |
| Measurements | One script for each result file | [`eval`](eval) |

[AGENTS.md](AGENTS.md) lists every folder, the commands and the rules for a change.

## What it catches, and what it misses

We took a month of real sales from Brazil's open government data, planted nine kinds of fraud, and sent the same requests
through PLEDGE's compiled contract and through models of the checks that lenders use today. For the signed test we rewrote each sale as an
Indian e-invoice and signed it with our TEST key, because nobody publishes a data set of signed ones. [Method and caveats](docs/evaluation.md)

![Fraud caught and honest requests stopped by each method](docs/images/charts/fraud-tradeoff.svg)

<!-- numbers:weak -->
- With a signed invoice, PLEDGE missed 4,000 of 18,000 frauds. All of them were second genuine invoices for one sale, or sales that never happened, with genuine papers.
- Warning about similar invoices raises the share caught from 77.8% to 88.9%, but the warning also appears on 9.4% of honest requests. The site shows the warning to financiers. The contract does not act on it.
- Without a government signature, as in Brazil, PLEDGE alone caught 43.4%. The simpler fingerprint of similar invoices caught 62.2%, and stopped 15.1% of honest requests. With the warning, PLEDGE refused or flagged 65.7% of the fraud and refused no honest request; it flagged 9.4% of them for a second look. That is the setup to use in Brazil, if financiers act on the warning.
- The company lien search caught more fraud than any other method. It also stopped 79.8% of honest requests.
<!-- /numbers -->

<details>
<summary>The full table, per kind of fraud</summary>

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

![Share of each kind of fraud caught by each method](docs/images/charts/fraud-by-kind.svg)

</details>

## What becomes public

Registering an Indian invoice with its QR code publishes all of it: both tax numbers, the invoice number, the date and the
amount. So use test invoices. The contract also takes a zero-knowledge proof, made in the seller's browser, that hides the
buyer and the invoice number and still blocks a second sale. The amount stays public. One hidden invoice, on testnet:

<!-- numbers:hidden_sale -->
| Step | Result | Transaction |
| --- | --- | --- |
| The seller registers the invoice by its proof | `REGISTERED` | [ab6de55a](https://stellar.expert/explorer/testnet/tx/ab6de55a39e5b141f78cba76993739b5e81a895c1d45011cceda066b9d816637) |
| The seller brings the same invoice again, this time with its QR code | `AlreadyRegistered` | [6846a197](https://stellar.expert/explorer/testnet/tx/6846a197113878c39c9738d6b6f50c08cc8ea96ec5fdc240bed373fd6e7ea730) |
| Financier A takes it and pays 4.89 USDC, without knowing the buyer from the ledger | `PAID` | [1076e59a](https://stellar.expert/explorer/testnet/tx/1076e59a1b53a8561298ceb703730b7b058d7575daacd9cfc4b7b3671c02c872) |
| Financier B tries the same invoice | `AlreadyPledged` | [67df746f](https://stellar.expert/explorer/testnet/tx/67df746ff07190da3728b3d1c1faf9b95e4864580cba262d5cc1eeb33559ff4c) |
<!-- /numbers -->

[Try it, and search the ledger for the buyer yourself](https://pledge.prashantthakur.dev/hide), or read
[how it works, what it costs, and what it does not hide](docs/privacy.md).

<!-- numbers:version -->
Testnet runs version 3 ([95040e6b](https://stellar.expert/explorer/testnet/tx/95040e6bb27ada5575121febeb9876f6e1a5e260ca0160f9b22b8de5a8b043dc)), after two days in public.
<!-- /numbers -->

## What it uses on Stellar

| Part | Why it is needed | Where |
|---|---|---|
| Soroban contract | An RSA-2048 check, one owner for each invoice, and a lock and a payment that cannot be separated | [`contracts/registry`](contracts/registry) |
| USDC and EURC | Advances and payments | `pledge`, `pay` |
| BN254 host functions | Check the zero-knowledge proof inside the contract | [`contracts/registry`](contracts/registry), [`circuits`](circuits/private-invoice) |
| Passkey accounts and sponsored fees | A seller signs with a fingerprint and needs no XLM | [`packages/wallet`](packages/wallet), [`relay.ts`](services/api/src/relay.ts) |

[What else runs around the register](docs/extras.md): a vault, invoice tokens, a buyer's payment record, an insurance pool, exchange rates, and checks that programs pay for.

## Check our claims

`pnpm verify` needs no key and no Rust. It reads testnet and compares it with what this repository says: that the deployed
contracts are the code here, that the real government signature is accepted and changed ones are not, that every recorded
transaction exists with the outcome we wrote down, and that every number in these documents comes from a result file. A block explorer
shows only that a refused transaction failed. The contract's reason is saved [here](eval/results/refusals.json) for each one, `verify` compares it
with the network's own record, and then it simulates the second lender's call to see that it would be refused again.

<!-- numbers:claims -->
| Claim | Measured | Repeat it |
| --- | --- | --- |
| An invoice never gets a second financier | 1,000 full cycles on testnet and 10,000 random sequences of calls: 0 broken rules | `node eval/soak.ts local 100 10` |
| 20 lenders pay for one invoice within 7 seconds | 5 races: 5 payments accepted, 95 refused, and no refused lender lost its money (version 2 of the contract) | `node eval/race.ts local` |
| Honest sellers are not refused | 0 of 60,724 honest requests stopped | `eval/fraud/run.sh` |
| Testnet decides like the test | 2,000 of 2,000 decisions the same | `node eval/testnet_sample.ts local 200` |
| A refusal has the contract's own reason | 117 of 121 saved from the network, which keeps it for about a week | `pnpm verify` |
| The signature check alone fits in one transaction | 8.26% of its instruction limit | `node eval/bench_rs256.ts testnet` |
| So does a zero-knowledge proof | 28.6% of the limit | `node eval/private_check.ts testnet` |
| The contracts on testnet are the code here | 14 of 14 | `node scripts/verify-wasm.ts` |
| GitHub built that code from this repository | 14 of 14 run a file that GitHub signed | `node scripts/signed-build.ts` |
<!-- /numbers -->

[Every measurement, with the command that repeats it](docs/evaluation.md#measured) ·
[Invariants](docs/invariants.md) · [Threat model](docs/threat-model.md) · [Design decisions](docs/design-decisions.md)

<!-- numbers:checks -->
298 contract tests, 424 tests of the packages and services, and 131 browser tests. 97.13% of the contract’s lines are covered. 10,000 random operation sequences broke no invariant. The fuzzer found no crash in 11,335 runs of contract operations, 14,715 of whole documents and 2,488,560 of the parsers alone. We also broke the contracts on purpose, 1,668 times, one small bug at a time. The tests noticed every bug.
<!-- /numbers -->

Every page, `/try` and `/twice` are tested in Chromium, Firefox and WebKit, which is Safari's engine. The desks need simulated passkeys, so
their tests run in Chromium only.

## The site, page by page

Every page runs against the contracts on testnet. The desks open an account for you: a passkey, or a throwaway test key.

| Page | What it is for | What you can do there |
| --- | --- | --- |
| [Home](https://pledge.prashantthakur.dev) | The problem and the answer, in one scroll | Watch testnet answer the replay, change one character of an invoice that India's tax portal signed, or check one of your own |
| [Cheat two lenders](https://pledge.prashantthakur.dev/twice) | What the register changes | Sell one invoice to two lending apps, first without the register and then with it |
| [Hide your customer](https://pledge.prashantthakur.dev/hide) | A public register without your customer list | Register an invoice by a zero-knowledge proof made in your browser, search the ledger for the customer, and be refused when you register it again openly |
| [One invoice, start to finish](https://pledge.prashantthakur.dev/try) | The life of one invoice, in about a minute | Play the seller, two financiers and the buyer with one button each, and see the second sale refused |
| [Check a pile](https://pledge.prashantthakur.dev/check) | For a lender, today, with real Indian e-invoices | Drop in PDFs or photos. Your browser checks each signature, finds copies and altered amounts, asks the register who holds them, and gives you a spreadsheet. The files stay on your computer |
| [How it works](https://pledge.prashantthakur.dev/how) | The life of one record | Follow the steps from a signed document to money, and the four levels of proof |
| [Fraud](https://pledge.prashantthakur.dev/fraud) | What the register catches, and what it cannot | Read the fraud test per kind of fraud, against four other checks, with the honest requests that were stopped and the misses |
| [Who needs it](https://pledge.prashantthakur.dev/market) | The first lenders, and what is built on the register | See who finances India's exporters, how a lender starts and what would stop it. Then put test USDC in the vault, see who got what when an invoice was split, and [work out a cover premium](https://pledge.prashantthakur.dev/market#price) |
| [Build](https://pledge.prashantthakur.dev/build) | For developers | Copy the one call that another contract makes before it pays, the client library and the paid check |
| [Seller](https://pledge.prashantthakur.dev/seller) | Get paid for an invoice | Paste a signed QR code or make a test invoice, register it, and offer it to financiers or to the vault |
| [Financier](https://pledge.prashantthakur.dev/factor) | Check, take and pay once | Take an invoice, with USDC or by paying the seller through a bank, be refused one that is held, print a letter that tells the buyer who to pay, split an invoice into notes, insure one and claim |
| [Buyer](https://pledge.prashantthakur.dev/buyer) | Pay the right person | Confirm a debt, pay whoever owns the invoice now, and see your own payment record |
| [Explorer](https://pledge.prashantthakur.dev/explorer) | Is this invoice taken? | Look up any invoice by its number, signed QR text or key, and see the attempts refused on this site |
| [Evidence](https://pledge.prashantthakur.dev/evidence) | Check it yourself | Every contract, transaction and measurement, and a button that compares each transaction with Stellar's own servers |
| [Withdraw](https://pledge.prashantthakur.dev/withdraw) | From USDC to a bank account | Sign in to a public test anchor and cash out. No real bank is contacted |

<details>
<summary>What each page looks like</summary>

<table>
<tr>
<td width="33%"><a href="https://pledge.prashantthakur.dev"><img src="docs/images/pages/home.jpg" alt="Home page: One invoice. One financier."></a><br><b>Home</b></td>
<td width="33%"><a href="https://pledge.prashantthakur.dev/try"><img src="docs/images/pages/try.jpg" alt="One invoice, start to finish"></a><br><b>One invoice, start to finish</b></td>
<td width="33%"><a href="https://pledge.prashantthakur.dev/how"><img src="docs/images/pages/how.jpg" alt="How it works: the life of one record"></a><br><b>How it works</b></td>
</tr>
<tr>
<td><a href="https://pledge.prashantthakur.dev/fraud"><img src="docs/images/pages/fraud.jpg" alt="Fraud: the second sale is refused"></a><br><b>Fraud</b></td>
<td><a href="https://pledge.prashantthakur.dev/market"><img src="docs/images/pages/market.jpg" alt="Who needs it: for lenders in five countries"></a><br><b>Who needs it</b></td>
<td><a href="https://pledge.prashantthakur.dev/build"><img src="docs/images/pages/build.jpg" alt="Build: ask the register before you pay"></a><br><b>Build</b></td>
</tr>
<tr>
<td><a href="https://pledge.prashantthakur.dev/seller"><img src="docs/images/pages/seller.jpg" alt="Seller desk: get paid for an invoice today"></a><br><b>Seller</b></td>
<td><a href="https://pledge.prashantthakur.dev/factor"><img src="docs/images/pages/factor.jpg" alt="Financier desk: check it, take it, pay once"></a><br><b>Financier</b></td>
<td><a href="https://pledge.prashantthakur.dev/buyer"><img src="docs/images/pages/buyer.jpg" alt="Buyer desk: pay the right person"></a><br><b>Buyer</b></td>
</tr>
<tr>
<td><a href="https://pledge.prashantthakur.dev/explorer"><img src="docs/images/pages/explorer.jpg" alt="Explorer: is this invoice taken?"></a><br><b>Explorer</b></td>
<td><a href="https://pledge.prashantthakur.dev/evidence"><img src="docs/images/pages/evidence.jpg" alt="Evidence: check it yourself"></a><br><b>Evidence</b></td>
<td><a href="https://pledge.prashantthakur.dev/check"><img src="docs/images/pages/check.jpg" alt="Check a pile of invoices: signed, altered, taken or sent twice"></a><br><b>Check a pile</b></td>
</tr>
<tr>
<td><a href="https://pledge.prashantthakur.dev/twice"><img src="docs/images/pages/twice.jpg" alt="Cheat two lenders: sell one invoice to two lending apps"></a><br><b>Cheat two lenders</b></td>
<td><a href="https://pledge.prashantthakur.dev/hide"><img src="docs/images/pages/hide.jpg" alt="Hide your customer: register an invoice without showing who has to pay it"></a><br><b>Hide your customer</b></td>
</tr>
</table>

</details>

## What is simulated

| Part | What happens here |
|---|---|
| Link between account and tax number | MOCK. A demo key approves it, and only for numbers that cannot exist |
| Invoices made on the site | Synthetic, signed with a TEST key. The contract marks each such record |
| Rupee exchange rate | MOCK, a fixed rate. No oracle on testnet has a rupee price. Real and euro rates are live |
| The seller on the financier desk | A demo account, so that one person can try that side alone |
| Withdrawals | A public TEST ANCHOR. No bank is contacted |
| The four lending apps | EXAMPLES with test money, written for this project. All run one code, and two of them also take each invoice in the register |
| Money | Circle's testnet USDC, without value |

The signature check is not simulated, and neither are the [government's keys](#how-it-works).

## Limits

- It protects only financiers who check it. Nobody outside this project uses it yet. If you finance invoices,
  [tell us how you check one today](https://github.com/Prashant-thakur77/pledge/issues/new?template=i-finance-invoices.yml).
- The government signs what the seller reports. A seller can get a genuine signature for a sale that never happened, and
  the contract cannot see that. Ask the buyer before you pay.
- It holds the keys of the government's two invoice portals. An invoice signed by a private portal gets the answer "unknown
  signer".
- A lender who pays by bank takes the invoice before it pays, and the contract cannot see a bank. If the payment fails, only that lender can hand
  the invoice back. The seller cannot offer it as new again.
- One sale can be registered once for each kind of proof. Where the country signs its invoices, accept only level 3.
- At levels 2 and 0, the amount and the buyer are the seller's word.
- A signed QR code stays valid after its invoice is cancelled at the tax office, and the contract cannot see that. It waits
  24 hours, the time in which India allows a cancellation.
- On testnet, this project holds every key that governs the contract. A real register would
  [share them out](docs/mainnet.md).
- Passkeys were tested with simulated devices, not yet with a range of real phones.
- The contracts and the circuit are not audited. The library that checks the zero-knowledge proof is a beta release.

## Contracts on testnet

<!-- numbers:main_contracts -->
| Contract | Address |
| --- | --- |
| Invoice register | [`CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ`](https://stellar.expert/explorer/testnet/contract/CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ) |
| Invoice vault | [`CCIEYCZYQXCNVVL25KQETCU2IQXNVQVC25W7GHCHEYPKQU6PGQVIZEDM`](https://stellar.expert/explorer/testnet/contract/CCIEYCZYQXCNVVL25KQETCU2IQXNVQVC25W7GHCHEYPKQU6PGQVIZEDM) |
| Notes, factory | [`CDHHNE5V4Q4XYAI7EIFRL5OYFQ7UMFTC6DOXKZBZAUAU44MBAH3COBN2`](https://stellar.expert/explorer/testnet/contract/CDHHNE5V4Q4XYAI7EIFRL5OYFQ7UMFTC6DOXKZBZAUAU44MBAH3COBN2) |
| Payment passport | [`CCZZACC6ACMAKU5YJDFQKEMNC3T4YHMAXVOJVOYWGT5GXEQYBMOQSEPM`](https://stellar.expert/explorer/testnet/contract/CCZZACC6ACMAKU5YJDFQKEMNC3T4YHMAXVOJVOYWGT5GXEQYBMOQSEPM) |
| Cover pool | [`CB35DAY5HXGNEVDEMCOLKNOMMV6FF4MKTE5GUOOBMFN3EXQQEKLOJTZX`](https://stellar.expert/explorer/testnet/contract/CB35DAY5HXGNEVDEMCOLKNOMMV6FF4MKTE5GUOOBMFN3EXQQEKLOJTZX) |
<!-- /numbers -->

[All contracts](docs/contracts.md), with a comparison of the code on the ledger and the code here.

## More

[Integration guide](docs/integrate.md) · [Market](docs/market.md) · [Evaluation](docs/evaluation.md) ·
[Before real money](docs/mainnet.md) · [Facts checked before building](docs/discovery.md)

## License

MIT
