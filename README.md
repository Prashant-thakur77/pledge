# PLEDGE

**Stops the same invoice from being financed twice.** For factors, funds and lending pools that pay in stablecoins.

[![CI](https://github.com/Prashant-thakur77/pledge/actions/workflows/ci.yml/badge.svg)](https://github.com/Prashant-thakur77/pledge/actions/workflows/ci.yml)
[![Live on testnet](https://img.shields.io/badge/live-pledge.prashantthakur.dev-8e3a5c)](https://pledge.prashantthakur.dev)
[![License: MIT](https://img.shields.io/badge/license-MIT-62584d)](LICENSE)

PLEDGE is a shared invoice register, written as a smart contract on Stellar. It checks the tax authority's signature on an
invoice, then lets one financier take it and pay the seller in the same transaction. After that it refuses everyone else
who offers money for the same document.

**[Open the live site](https://pledge.prashantthakur.dev)** (testnet, no wallet needed) ·
**[Watch the film](https://youtu.be/7NRyAEa7Tw8)** (4:56) · [Try it in three minutes](#try-it-in-three-minutes) ·
[Check our claims](#check-our-claims) · [Use it in your contract](docs/integrate.md)

![The testnet contract answers five steps: it registers an invoice, refuses twice the amount, pays the first factor and refuses the second](docs/images/replay.gif)

<!-- numbers:glance -->
| Signed invoices, sent to the compiled contract | Refused |
| --- | --- |
| The same invoice sold a second time | **100%** of 2,000 |
| The amount raised before the first sale | **100%** of 2,000 |
| An invented invoice with a valid number | **100%** of 2,000 |
| A fake sale that both companies confirm: PLEDGE cannot see it | **0%** of 2,000 |
| **Honest requests** | **0** of 60,724 |

The test had 9 kinds of fraud. PLEDGE caught 77.8% of all of it: every case of 7 kinds and none of the other 2.
<!-- /numbers -->

## One invoice, offered three times

Each row is a transaction on testnet. The invoice is synthetic and signed with a TEST key.

<!-- numbers:replay -->
| Step | The contract answers | Transaction |
| --- | --- | --- |
| Register the invoice with one changed character | `BadGovSignature` | [3855da77](https://stellar.expert/explorer/testnet/tx/3855da77c06f1d87304d6bec6299d117e521c5c4d98287b730447980cccce105) |
| Register the original invoice | `REGISTERED` | [79e637f0](https://stellar.expert/explorer/testnet/tx/79e637f0d72623f0227571d3af06dfad35feb264c24ee2da67a6aef33d452525) |
| Factor A asks for 15.83 USDC on an inflated amount | `AmountExceedsSigned` | [750ef0cc](https://stellar.expert/explorer/testnet/tx/750ef0cc4ee746a0301ecceac0f501e2137124737b4480622fe8163a9b1638dc) |
| Factor A locks the invoice and pays 7.97 USDC in one transaction | `PLEDGED` | [f9ef3758](https://stellar.expert/explorer/testnet/tx/f9ef37587e1ed8b879202a9ad807a044750aa916d33c39d9d814d62d56348ef3) |
| Factor B tries to finance the same invoice | `AlreadyPledged` | [c2f0aa93](https://stellar.expert/explorer/testnet/tx/c2f0aa93854f0916755206977be033e7a8e59eaef43969969799cdecf4cbe586) |
| The buyer pays 9.96 USDC, which goes to Factor A | `PAID` | [701c5844](https://stellar.expert/explorer/testnet/tx/701c5844cf9ce4c0c296e7547cfc46b707a4cb6b813e286291b64bc66fdff317) |
<!-- /numbers -->

## Why it matters

A factor who is handed an invoice has no shared place to ask whether it is real and whether someone has already bought it.
First Brands filed for bankruptcy in September 2025 with about
[$2.3 billion in factoring liabilities](https://www.willkie.com/publications/2026/01/first-brands-how-to-avoid-being-two-timed-by-your-collateral).
US prosecutors describe one invoice for $8,976.24 that was sold as $17,826.26 and then again as
[$463,734.92](https://www.truckpartsandservice.com/business/finance/article/15820570/prosecutors-reveal-details-of-multibillion-dollar-fraud-at-first-brands).
These are allegations.

India and Brazil now require registers for the platforms they license. A lender who pays in stablecoins across a border has
nowhere to look. [Who would use it first](docs/market.md)

It has to be a shared ledger for two reasons. Lenders who compete with each other can all write to it, and nobody can
quietly change an entry. And the check moves the money: locking the invoice and paying the seller are one transaction, so no
second lender fits in between.

## Try it in three minutes

1. On the [seller desk](https://pledge.prashantthakur.dev/seller), press **Use a throwaway test key**, then **Make a test
   invoice**, **Register invoice** and **Offer it**. You need no wallet, and the fees are paid for you.
2. On the [financier desk](https://pledge.prashantthakur.dev/factor), press **Get 25 test USDC** and finance that invoice.
3. Under **Held by others**, try to finance an invoice that somebody else holds. The contract refuses before any money moves.
4. The [explorer](https://pledge.prashantthakur.dev/explorer) shows the invoice's history as the ledger has it.

## How it works

![A seller registers an invoice, one financier locks it and pays, the buyer pays the owner](docs/images/how-it-works.svg)

1. **Register.** The contract checks the document and stores its hash, amount and level of proof.
2. **Finance.** The seller offers the invoice. A financier takes it, and the advance reaches the seller in the same
   transaction. It cannot be more than a set share of the signed amount.
3. **Pay.** The buyer pays through the contract, which sends the money to whoever owns the invoice.

The contract never holds money, and it has no token. Another contract needs one call before it pays. That call fails if the
invoice is taken, unknown, disputed, too weakly proven, or worth less than the advance:

```rust
register.lock(&me, &key, &owner, &advance, &usdc, &3);
```

Not every country signs its invoices, so each record says how much the contract could prove:

| Level | Proof | Example |
|---|---|---|
| 3, government signed | The tax authority's RSA-2048 signature over seller, buyer, date and amount | Indian e-invoice |
| 2, valid document number | The number's structure and check digit, and that its issuer is this seller | Brazilian NF-e |
| 1, buyer confirmed | The buyer signs for the debt | Any country |
| 0, unverified | The seller's word. It counts towards the seller's public total | Last resort |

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

## What it catches, and what it misses

We took a month of real invoices from Brazil's open government data, planted nine kinds of fraud, and sent the same requests
through PLEDGE's compiled contract and through models of the checks that lenders use today. The signed invoices carry a TEST
key, because nobody publishes a data set of signed ones. [Method and caveats](docs/evaluation.md)

![Fraud caught and honest requests stopped by each method](docs/images/charts/fraud-tradeoff.svg)

<!-- numbers:weak -->
- With a signed invoice, PLEDGE missed 4,000 of 18,000 frauds. All of them were second genuine invoices for one sale, or fake sales that both companies confirmed.
- Warning about similar invoices raises the share caught from 77.8% to 88.9%, but the warning also appears on 9.4% of honest requests. The site shows the warning to financiers. The contract does not act on it.
- Without a government signature, as in Brazil, PLEDGE alone caught 43.4%. The simpler fingerprint of similar invoices caught 62.2%, and stopped 15.1% of honest requests. With the warning, PLEDGE refused or flagged 65.7% of the fraud and refused no honest request; it flagged 9.4% of them for a second look. That is the setup to use in Brazil, if financiers act on the warning.
- The company lien search caught more fraud than any other method. It also stopped 79.8% of honest requests.
<!-- /numbers -->

<details>
<summary>The full table, per kind of fraud</summary>

<!-- numbers:fraud -->
78,724 requests: 60,724 honest ones from February 2024 and 2,000 of each fraud.

|  | Company lien search | Fingerprint: seller and number | Fingerprint: similar invoices | PLEDGE, document number | PLEDGE, signed |
| --- | --- | --- | --- | --- | --- |
| **Honest requests stopped** | **79.8%** | **0%** | **15.1%** | **0%** | **0%** |
| **All fraud caught** | **97.3%** | **33.3%** | **62.2%** | **43.4%** | **77.8%** |
| Same invoice sold twice | 100% | 100% | 100% | 100% | 100% |
| Sold again after a part payment | 100% | 100% | 100% | 100% | 100% |
| Resold with a higher amount | 100% | 100% | 100% | 100% | 100% |
| Amount raised before the first sale | 81.2% | 0% | 6.3% | 0% | 100% |
| Copy with a changed number | 100% | 0% | 100% | 0% | 100% |
| Invented, invalid number | 98.5% | 0% | 18% | 90.9% | 100% |
| Invented, valid number | 98.6% | 0% | 16.6% | 0% | 100% |
| Same sale, second genuine invoice | 100% | 0% | 100% | 0% | 0% |
| Fake sale confirmed by the buyer | 97.8% | 0% | 18.6% | 0% | 0% |
<!-- /numbers -->

![Share of each kind of fraud caught by each method](docs/images/charts/fraud-by-kind.svg)

</details>

## What becomes public

Today, registering an Indian invoice publishes its whole QR code: both tax numbers, the invoice number, the date and the
amount. So use test invoices. Version 3 of the contract also takes a zero-knowledge proof, made in the seller's browser,
that hides the buyer and the invoice number and still blocks a second sale. The amount stays public.
[How it works, what it costs, and what it does not hide](docs/privacy.md)

<!-- numbers:version -->
Testnet runs version 2. The source code here is version 3. It is proposed ([ad62d527](https://stellar.expert/explorer/testnet/tx/ad62d52750adc7f5745fb92889401bbb91fbbe27afa7de5f4e43304fbedf3ef8)), waits two days in public like every change, and can run from 2026-12-26 09:52 UTC.
<!-- /numbers -->

## What it uses on Stellar

| Part | Why it is needed | Where |
|---|---|---|
| Soroban contract | An RSA-2048 check, one owner for each invoice, and a lock and a payment that cannot be separated | [`contracts/registry`](contracts/registry) |
| USDC and EURC | Advances and payments | `pledge`, `pay` |
| BN254 host functions | Check the zero-knowledge proof inside the contract | [`contracts/registry`](contracts/registry), [`circuits`](circuits/private-invoice) |
| Passkey accounts and sponsored fees | A seller signs with a fingerprint and needs no XLM | [`packages/wallet`](packages/wallet), [`relay.ts`](services/api/src/relay.ts) |
| Reflector and Chainlink prices | Cap the advance on an invoice in another currency | [`fx.rs`](contracts/registry/src/fx.rs), [`contracts/price-guard`](contracts/price-guard) |
| x402 | A program buys one answer for a fraction of a cent, without an account | [`paid.ts`](services/api/src/paid.ts), [`agents/underwriter`](agents/underwriter) |
| Contract events | The explorer rebuilds each invoice from them | [`indexer.ts`](services/api/src/indexer.ts) |
| SEP-10, SEP-45 and SEP-24 | Turn the advance into a bank transfer through an anchor | [`/withdraw`](https://pledge.prashantthakur.dev/withdraw) |

## Check our claims

`pnpm verify` needs no key and no Rust. It reads testnet and compares it with what this repository says: that the deployed
contracts are the code here, that the real government signature is accepted and changed ones are not, that every recorded
transaction exists with the outcome we wrote down, and that every number in these documents comes from a result file.

<!-- numbers:claims -->
| Claim | Measured | Repeat it |
| --- | --- | --- |
| An invoice never gets a second financier | 1,000 full cycles on testnet and 10,000 random sequences of calls: 0 broken rules | `node eval/soak.ts local 100 10` |
| Honest sellers are not refused | 0 of 60,724 honest requests stopped | `eval/fraud/run.sh` |
| Testnet decides like the test | 2,000 of 2,000 decisions the same | `node eval/testnet_sample.ts local 200` |
| The signature check fits in one transaction | 8.26% of its instruction limit | `node eval/bench_rs256.ts testnet` |
| So does a zero-knowledge proof | 28.6% of the limit | `node eval/private_check.ts testnet` |
| The contracts on testnet are the code here | 10 of 11, and the register once its waiting upgrade has run | `node scripts/verify-wasm.ts` |
<!-- /numbers -->

[Every measurement, with the command that repeats it](docs/evaluation.md#measured) ·
[Invariants](docs/invariants.md) · [Threat model](docs/threat-model.md) · [Design decisions](docs/design-decisions.md)

<!-- numbers:checks -->
175 contract tests, 98 tests of the packages and services, and 41 browser tests. 96.79% of the contract’s lines are covered. 10,000 random operation sequences broke no invariant. The fuzzer found no crash in 14,199 runs of contract operations, 17,497 of whole documents and 2,561,482 of the parsers alone.
<!-- /numbers -->

## The site, page by page

Every page runs against the contracts on testnet. The four desks open an account for you: a passkey, or a throwaway test key.

| Page | What it is for | What you can do there |
| --- | --- | --- |
| [Home](https://pledge.prashantthakur.dev) | The problem and the answer, in one scroll | Watch testnet answer the replay, and change one character of a signed invoice to see the check fail |
| [How it works](https://pledge.prashantthakur.dev/how) | The life of one record | Follow the steps from a signed document to money, and the four levels of proof |
| [Fraud](https://pledge.prashantthakur.dev/fraud) | What the register catches, and what it cannot | Read the fraud test per kind of fraud, with the honest requests that were stopped and the misses |
| [Market](https://pledge.prashantthakur.dev/market) | What a financed invoice can become | Fund the vault, see notes traded on an exchange, and [work out a cover premium](https://pledge.prashantthakur.dev/market#price) |
| [Build](https://pledge.prashantthakur.dev/build) | For developers | Copy the one call that another contract makes before it pays, the client library and the paid check |
| [Seller](https://pledge.prashantthakur.dev/seller) | Get paid for an invoice | Paste a signed QR code or make a test invoice, register it, and offer it to financiers or to the vault |
| [Financier](https://pledge.prashantthakur.dev/factor) | Check, take and pay once | Take an invoice, be refused one that is held, split one into notes, insure one and claim |
| [Buyer](https://pledge.prashantthakur.dev/buyer) | Pay the right person | Confirm a debt, pay whoever owns the invoice now, and see your own payment record |
| [Explorer](https://pledge.prashantthakur.dev/explorer) | Is this invoice taken? | Look up any invoice by its number, signed QR text or key, and see every refused attempt |
| [Evidence](https://pledge.prashantthakur.dev/evidence) | Check it yourself | Every contract, transaction and measurement, and a button that compares each transaction with Stellar's own servers |
| [Withdraw](https://pledge.prashantthakur.dev/withdraw) | From USDC to a bank account | Sign in to a public test anchor and cash out. No real bank is contacted |

<details>
<summary>What each page looks like</summary>

<table>
<tr>
<td width="33%"><a href="https://pledge.prashantthakur.dev"><img src="docs/images/pages/home.jpg" alt="Home page: One invoice. One financier."></a><br><b>Home</b></td>
<td width="33%"><a href="https://pledge.prashantthakur.dev/how"><img src="docs/images/pages/how.jpg" alt="How it works: the life of one record"></a><br><b>How it works</b></td>
<td width="33%"><a href="https://pledge.prashantthakur.dev/fraud"><img src="docs/images/pages/fraud.jpg" alt="Fraud: the second sale is refused"></a><br><b>Fraud</b></td>
</tr>
<tr>
<td><a href="https://pledge.prashantthakur.dev/market"><img src="docs/images/pages/market.jpg" alt="Market: an invoice you can pass on"></a><br><b>Market</b></td>
<td><a href="https://pledge.prashantthakur.dev/build"><img src="docs/images/pages/build.jpg" alt="Build: ask the register before you pay"></a><br><b>Build</b></td>
<td><a href="https://pledge.prashantthakur.dev/seller"><img src="docs/images/pages/seller.jpg" alt="Seller desk: get paid for an invoice today"></a><br><b>Seller</b></td>
</tr>
<tr>
<td><a href="https://pledge.prashantthakur.dev/factor"><img src="docs/images/pages/factor.jpg" alt="Financier desk: check it, take it, pay once"></a><br><b>Financier</b></td>
<td><a href="https://pledge.prashantthakur.dev/buyer"><img src="docs/images/pages/buyer.jpg" alt="Buyer desk: pay the right person"></a><br><b>Buyer</b></td>
<td><a href="https://pledge.prashantthakur.dev/explorer"><img src="docs/images/pages/explorer.jpg" alt="Explorer: is this invoice taken?"></a><br><b>Explorer</b></td>
</tr>
<tr>
<td><a href="https://pledge.prashantthakur.dev/evidence"><img src="docs/images/pages/evidence.jpg" alt="Evidence: check it yourself"></a><br><b>Evidence</b></td>
<td><a href="https://pledge.prashantthakur.dev/withdraw"><img src="docs/images/pages/withdraw.jpg" alt="Withdraw: from USDC to a bank account"></a><br><b>Withdraw</b></td>
<td></td>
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
| Example pool | EXAMPLE, written for this project |
| Money | Circle's testnet USDC, without value |

The signature check itself is real. The contract holds the public keys that India's e-invoice portal publishes, and the
sample invoice on the home page was signed with one of them.

## Limits

- It protects only financiers who check it. Nobody outside this project uses it yet.
- Two companies that collude can still get a signed invoice for a sale that never happened.
- One sale can be registered once for each kind of proof. Where the country signs its invoices, accept only level 3.
- At levels 2 and 0, the amount and the buyer are the seller's word.
- A signed QR code stays valid after its invoice is cancelled at the tax office, and the contract cannot see that. It waits
  24 hours, the time in which India allows a cancellation.
- On testnet, this project holds every key that governs the contract. A real register would
  [share them out](docs/mainnet.md).
- Passkeys were tested with simulated devices, not yet with a range of real phones.
- The contracts and the circuit are not audited.

## Run it

Nothing needs installing to judge it: the [live site](https://pledge.prashantthakur.dev) runs every flow on testnet. On your
own machine you need Node 22.18 or later and pnpm 12.

```bash
git clone https://github.com/Prashant-thakur77/pledge && cd pledge
pnpm install
pnpm start      # the site on http://localhost:3000, against the testnet contracts
```

| Command | What it does | Also needs |
|---|---|---|
| `pnpm verify` | Compares testnet with what this repository says | |
| `pnpm replay` | The replay above, with new transactions on testnet | |
| `pnpm agent` | A program that buys checks and decides on loans. It makes its own test key and stops at its budget | |
| `pnpm demo` | Everything on a Stellar network of your own. The first start downloads about 1.6 GB | Docker |
| `pnpm typecheck && pnpm test` | Tests of the packages and services | |
| `pnpm test:e2e` | The whole journey in a browser | Docker, and once `pnpm -C apps/web exec playwright install chromium` |
| `cargo test --workspace` | Contract tests | Rust |
| `eval/fraud/run.sh --smoke` | The fraud test on 1,000 invoices | Rust, stellar-cli, Python 3 |

No setting is required. If port 3000 is taken, put `PORT=3100` in front of `pnpm start` or `pnpm demo`. After `pnpm demo`,
`docker rm -f pledge-local` removes its network. [`.env.example`](.env.example) lists the optional settings, and
[AGENTS.md](AGENTS.md) describes the repository.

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

<details>
<summary>All contracts, with a comparison of the code on the ledger and the code here</summary>

<!-- numbers:contracts -->
| Contract | Address | Code on the ledger |
| --- | --- | --- |
| Invoice registry | [`CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ`](https://stellar.expert/explorer/testnet/contract/CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ) | the version before `pledge_registry.wasm` built here, which waits its two days |
| Example pool (EXAMPLE) | [`CA3MQTCWTTVEXDDJMHX6B5G2KDT73SGAD33PIOS3FJ2J2QOJZKIS7VYM`](https://stellar.expert/explorer/testnet/contract/CA3MQTCWTTVEXDDJMHX6B5G2KDT73SGAD33PIOS3FJ2J2QOJZKIS7VYM) | same as `example_pool.wasm` built here |
| USDC (Circle) | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | another party's contract |
| EURC (Circle) | [`CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ`](https://stellar.expert/explorer/testnet/contract/CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ) | another party's contract |
| Exchange rates (Reflector) | [`CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W`](https://stellar.expert/explorer/testnet/contract/CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W) | another party's contract |
| Rupee rate (MOCK) | [`CDIPJBDJZSN3YQUSQWKEL4ABEDG6NMLSGM2EG7EQE3SZL54SRV6WHX6B`](https://stellar.expert/explorer/testnet/contract/CDIPJBDJZSN3YQUSQWKEL4ABEDG6NMLSGM2EG7EQE3SZL54SRV6WHX6B) | same as `mock_oracle.wasm` built here |
| Receivable notes, factory | [`CDHHNE5V4Q4XYAI7EIFRL5OYFQ7UMFTC6DOXKZBZAUAU44MBAH3COBN2`](https://stellar.expert/explorer/testnet/contract/CDHHNE5V4Q4XYAI7EIFRL5OYFQ7UMFTC6DOXKZBZAUAU44MBAH3COBN2) | same as `pledge_notes.wasm` built here |
| Invoice vault | [`CCIEYCZYQXCNVVL25KQETCU2IQXNVQVC25W7GHCHEYPKQU6PGQVIZEDM`](https://stellar.expert/explorer/testnet/contract/CCIEYCZYQXCNVVL25KQETCU2IQXNVQVC25W7GHCHEYPKQU6PGQVIZEDM) | same as `pledge_vault.wasm` built here |
| Local-currency payment | [`CAK5YZK5UTJG3RHL2BLXZTHXUTJCEVKIMAIUTQP2M2QNSW3DA3BFFMFT`](https://stellar.expert/explorer/testnet/contract/CAK5YZK5UTJG3RHL2BLXZTHXUTJCEVKIMAIUTQP2M2QNSW3DA3BFFMFT) | same as `pledge_local_pay.wasm` built here |
| Agent account (spending limit) | [`CDD3XJJG7ZPKEF54KKWO7FJAHPOLJ626MDS5ECRVEVX3CDAOBK6QNRRM`](https://stellar.expert/explorer/testnet/contract/CDD3XJJG7ZPKEF54KKWO7FJAHPOLJ626MDS5ECRVEVX3CDAOBK6QNRRM) | same as `agent_account.wasm` built here |
| Post-quantum account (ML-DSA-44) | [`CBOIWBM66WDVLKZGRSCZWHPRQEVFHHT5KUWWZWDFCJXGIWXH5XYJVCKG`](https://stellar.expert/explorer/testnet/contract/CBOIWBM66WDVLKZGRSCZWHPRQEVFHHT5KUWWZWDFCJXGIWXH5XYJVCKG) | same as `pq_account.wasm` built here |
| Payment passport | [`CCZZACC6ACMAKU5YJDFQKEMNC3T4YHMAXVOJVOYWGT5GXEQYBMOQSEPM`](https://stellar.expert/explorer/testnet/contract/CCZZACC6ACMAKU5YJDFQKEMNC3T4YHMAXVOJVOYWGT5GXEQYBMOQSEPM) | same as `pledge_passport.wasm` built here |
| Cover pool | [`CB35DAY5HXGNEVDEMCOLKNOMMV6FF4MKTE5GUOOBMFN3EXQQEKLOJTZX`](https://stellar.expert/explorer/testnet/contract/CB35DAY5HXGNEVDEMCOLKNOMMV6FF4MKTE5GUOOBMFN3EXQQEKLOJTZX) | same as `pledge_cover.wasm` built here |
| Price guard | [`CDRACADGYO57U7CMQCIAXMXUUFGWFJGFRYTDTFOETNECL2FTXNO2DWJV`](https://stellar.expert/explorer/testnet/contract/CDRACADGYO57U7CMQCIAXMXUUFGWFJGFRYTDTFOETNECL2FTXNO2DWJV) | same as `price_guard.wasm` built here |

10 of 11 contracts this project deployed run exactly the Wasm that `stellar contract build` makes from commit `38c5b6e`: the hashes of the code fetched from the ledger and of the local build are the same (`node scripts/verify-wasm.ts`, 2026-12-24 10:58 UTC). CI rebuilds the register and the note and fails if their hashes differ from the deployed ones.

Registry Wasm SHA-256: `2fdfb9528b310a5a4ac709147ad1ee7742544ae706d18a799b01fdd294eb2d71`

Version 2 replaced `873a566c…` through the contract's own governance: two of three keys proposed it ([ff8e70b0](https://stellar.expert/explorer/testnet/tx/ff8e70b01da0816ff71aa54f6ef219927b9d7906d28a61d970ff071136306d23); on testnet this project holds all three), and it was carried out after two days in public ([962f9137](https://stellar.expert/explorer/testnet/tx/962f913784a2e0d64ffc9c5118a2e7bd664ab95189f9619cbb6d131a1d6496e7)).

The source code here is version 3, `197681abda3d802db51cd55aa61a39597c2cdb778615ce273b2fc1d45f61041e`. Two of three keys proposed it ([ad62d527](https://stellar.expert/explorer/testnet/tx/ad62d52750adc7f5745fb92889401bbb91fbbe27afa7de5f4e43304fbedf3ef8)). The contract makes every change wait two days in public, so version 2 runs until 2026-12-26 09:52 UTC.

On the Stellar Registry the contract is [`unverified/pledge`](https://testnet.rgstry.xyz/contracts/unverified/pledge) ([52adafa5](https://stellar.expert/explorer/testnet/tx/52adafa509d10f66c0ac34533ddd9e560d186216facfc517f79936cc9b0084f5)) and its code is [`unverified/pledge-registry`](https://testnet.rgstry.xyz/wasms/unverified/pledge-registry) 1.0.0 ([5e02f91e](https://stellar.expert/explorer/testnet/tx/5e02f91e07d38f236c76bb51b3b3c5494066437a7467fbaf9b03f17580613110)).
<!-- /numbers -->

</details>

## What is built around it

Once an invoice can be taken only once, it can be passed on, pooled and insured. A vault finances invoices under fixed rules,
notes split one into tokens, a passport keeps each buyer's payment record, and a cover pool insures an invoice at a price
set by that record. They are separate contracts that call the register. [All of them, and where to try them](docs/extras.md)

## More

[Integration guide](docs/integrate.md) · [Market](docs/market.md) · [Evaluation](docs/evaluation.md) ·
[Before real money](docs/mainnet.md) · [Facts checked before building](docs/discovery.md)

## License

MIT
