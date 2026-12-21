# PLEDGE

[![CI](https://github.com/Prashant-thakur77/pledge/actions/workflows/ci.yml/badge.svg)](https://github.com/Prashant-thakur77/pledge/actions/workflows/ci.yml)

**One invoice, one financier.** PLEDGE is a shared invoice register on Stellar. Its contract checks the government's
signature on an invoice, then lets one financier take it and pay the seller in the same transaction.
After that, it refuses everyone else who offers money for the same document.

**[Open the live site](https://pledge.prashantthakur.dev)** (testnet, no wallet needed) ·
[Evidence](https://pledge.prashantthakur.dev/evidence) · [Use it in your contract](docs/integrate.md)

![The testnet contract answers five steps: it registers an invoice, refuses twice the amount, pays the first factor and refuses the second](docs/images/replay.gif)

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

A factor who is handed an invoice has no shared place to ask whether it is real and whether someone has already bought
it. First Brands filed for bankruptcy in September 2025 with about
[$2.3 billion in factoring liabilities](https://www.willkie.com/publications/2026/01/first-brands-how-to-avoid-being-two-timed-by-your-collateral).
US prosecutors describe one invoice for $8,976.24 that was sold as $17,826.26 and then again as
[$463,734.92](https://www.truckpartsandservice.com/business/finance/article/15820570/prosecutors-reveal-details-of-multibillion-dollar-fraud-at-first-brands).
These are allegations.

India and Brazil now require registers for their own licensed platforms. Nothing covers a lender who pays in stablecoins
across a border. [Who needs this](docs/market.md)

## How it works

![A seller registers an invoice, one financier locks it and pays, the buyer pays the owner](docs/images/how-it-works.svg)

| Change one character, and the signature check fails | A second financier is refused |
| --- | --- |
| ![The home page after one character of a signed invoice was changed. The contract refuses the signature](docs/images/tampered.png) | ![The financier page. An invoice that another financier holds is refused](docs/images/refused.png) |

1. **Register.** The contract checks the document and stores its hash, amount and proof level.
2. **Finance.** The seller offers the invoice. A financier takes it, and the advance reaches the seller in the same
   transaction. The contract caps the advance at a share of the signed amount, converted at Reflector's exchange rate.
3. **Pay.** The buyer pays through the contract, which sends the money to whoever owns the invoice.

The contract never holds money, and it has no token.

Not every country signs its invoices, so each record says how much the contract could prove:

| Level | Proof | Example |
|---|---|---|
| 3, government signed | The contract verifies the tax authority's RSA-2048 signature over seller, buyer, date and amount | India e-invoice QR code |
| 2, valid document number | The contract checks the number's structure and check digit, and that its issuer is this seller | Brazil NF-e |
| 1, buyer confirmed | The buyer signs for the debt | Any country |
| 0, unverified | The seller's word. Counts towards the seller's public total | Last resort |

Another contract needs one call before it pays. The transaction fails if the invoice is taken, unknown, disputed, too
weakly proven, or worth less than the advance:

```rust
register.lock(&me, &key, &owner, &advance, &usdc, &3);
```

## Results

The test took real invoices from Brazil's open government data, added nine kinds of fraud and sent the same requests
through PLEDGE's compiled contract and through models of the registers that exist today. The signed documents carry a
TEST key, because no open data set of signed invoices exists.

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

What it does not do:

<!-- numbers:weak -->
- With a signed invoice, PLEDGE missed 4,000 of 18,000 frauds. All of them were second genuine invoices for one sale, or fake sales that both companies confirmed.
- Warning about similar invoices raises the share caught from 77.8% to 88.9%, but the warning also appears on 9.4% of honest requests. The site shows the warning to financiers. The contract does not act on it.
- Without a government signature, as in Brazil, PLEDGE alone caught 43.4%. The simpler fingerprint of similar invoices caught 62.2%, and stopped 15.1% of honest requests. With the warning, PLEDGE refused or flagged 65.7% of the fraud and refused no honest request; it flagged 9.4% of them for a second look. That is the setup to use in Brazil, if financiers act on the warning.
- The company lien search caught more fraud than any other method. It also stopped 79.8% of honest requests.
<!-- /numbers -->

[Method, caveats and the other month](docs/evaluation.md)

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
| Notes and the vault on testnet | 13 steps, 0 refusals that moved money; one vault share went from 1.0000 to 1.0444 USDC | testnet, version 1 | `node eval/notes_vault_check.ts testnet` |
| A buyer confirms an invoice with an ML-DSA-44 signature on testnet | 3,122,163 instructions, 0.8% of the limit | testnet, version 1 | `node eval/accounts_check.ts testnet` |
| An agent account with a daily limit pays for a check over x402 | HTTP 200; 3 calls outside its rules refused | testnet, version 1 | `node eval/accounts_check.ts testnet` |
| Live pages, Lighthouse | accessibility 100, performance 98 or better | the live site | `node eval/lighthouse.ts <url>` |
<!-- /numbers -->

## What it uses on Stellar

| Part | Role | Where |
|---|---|---|
| Soroban contract | RSA-2048 signature check, one owner per invoice, atomic lock and advance | [`contracts/registry`](contracts/registry), [`contracts/crypto`](contracts/crypto) |
| USDC and EURC token contracts | Advances and payments | `pledge`, `pay` |
| Passkey smart accounts | Sellers, buyers and financiers sign with a fingerprint or a face | [`packages/wallet`](packages/wallet) |
| Fee sponsorship (Channels relayer) | Visitors need no XLM. When the relayer is down, the service pays from its own testnet key | [`relay.ts`](services/api/src/relay.ts) |
| Reflector exchange rates | Cap the advance, with checks for stale and jumping rates | [`fx.rs`](contracts/registry/src/fx.rs) |
| x402 | Programs pay 0.001 USDC for a check | [`paid.ts`](services/api/src/paid.ts), [`agents/underwriter`](agents/underwriter) |
| RPC events | The explorer rebuilds each invoice from its events | [`indexer.ts`](services/api/src/indexer.ts) |
| SEP-45, SEP-10 and SEP-24 | Withdraw the advance through an anchor | [`/withdraw`](https://pledge.prashantthakur.dev/withdraw) |
| Contract-to-contract calls | An example pool takes the lock before it pays | [`contracts/example-pool`](contracts/example-pool) |
| SEP-41 tokens made by a contract | A held invoice becomes notes that holders redeem pro rata; a vault finances invoices that meet its rules | [`contracts/notes`](contracts/notes), [`contracts/vault`](contracts/vault), [`/market`](https://pledge.prashantthakur.dev/market) |
| Contract accounts (`__check_auth`) | An agent key limited to listed payees and a daily amount, paying over x402 | [`contracts/agent-account`](contracts/agent-account) |
| ML-DSA-44 verification (protocol 30) | A buyer confirms an invoice with a post-quantum signature | [`contracts/pq-account`](contracts/pq-account), [`docs/accounts.md`](docs/accounts.md) |

## Beyond the register

Once an invoice can be taken only once, it can be passed on and pooled. These are separate contracts that call the
register, and most can be tried on the live site:

- **The vault.** Anyone deposits test USDC for shares on the [market page](https://pledge.prashantthakur.dev/market).
  A seller offers an invoice to the vault from the [seller desk](https://pledge.prashantthakur.dev/seller), and the
  vault finances it only if it meets rules fixed in the contract. [How it works](docs/notes-and-vault.md)
- **Receivable notes.** On the [financier desk](https://pledge.prashantthakur.dev/factor), a financier splits a held
  invoice into notes and sends some on. When the buyer pays, each holder redeems a share. Redeeming earlier is refused.
- **Notes on an exchange, and paying in local money.** Notes are ordinary Stellar tokens, so a Soroswap pool can price
  them before the invoice is due. A second contract swaps a buyer's MOCK rupee tokens for exactly what is owed and pays
  the register in one transaction. [Both runs](docs/soroswap.md)
- **A payment record, and cover priced from it.** A passport records, from the register alone, whether each buyer paid
  by the due date. A cover pool insures financed invoices at a rate set by that record; on a claim it pays and takes
  the invoice over, so a late payment reaches the pool. Insure an invoice and claim on the
  [financier desk](https://pledge.prashantthakur.dev/factor); every financed invoice in the explorer shows its buyer's
  record. Anyone can [work out a premium](https://pledge.prashantthakur.dev/market#price) on the site with the pool's own sums. [How it works](docs/cover.md)
- **Contract accounts.** An agent account pays for checks over x402 within a daily limit, and a buyer account confirms
  invoices with a post-quantum ML-DSA-44 signature. [Both accounts](docs/accounts.md)

## Run it

Nothing needs installing to judge it: the [live site](https://pledge.prashantthakur.dev) runs every flow on testnet.

To run it yourself you need Node 22.18 or later (CI uses 24), pnpm 12 and Docker. This starts a local Stellar network,
the contracts, test invoices and the site on http://localhost:3000. The first start downloads about 1.6 GB.

```bash
git clone https://github.com/Prashant-thakur77/pledge && cd pledge
pnpm install
pnpm demo
```

| Command | What it does |
|---|---|
| `cargo test --workspace` | Contract tests. Needs Rust |
| `pnpm typecheck && pnpm test` | Tests of the packages and services |
| `pnpm test:e2e` | The whole journey in a browser |
| `pnpm replay` | The replay above, with new transactions on testnet. Needs no keys |
| `pnpm agent` | The underwriting program. It makes its own test key and stops at its budget |
| `eval/fraud/run.sh --smoke` | The fraud test on 1,000 invoices. Needs Rust, stellar-cli and Python 3 |

The testnet rows in the table of measurements were made with this project's keys, which stay private. Each script also
runs on your own network: start `pnpm demo`, then use the `local` command shown.

No setting is required. [`.env.example`](.env.example) lists the optional ones, and [AGENTS.md](AGENTS.md) describes the
repository.

## Contracts on testnet

<!-- numbers:contracts -->
| Contract | Address |
| --- | --- |
| Invoice registry | [`CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ`](https://stellar.expert/explorer/testnet/contract/CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ) |
| Example pool (EXAMPLE) | [`CA3MQTCWTTVEXDDJMHX6B5G2KDT73SGAD33PIOS3FJ2J2QOJZKIS7VYM`](https://stellar.expert/explorer/testnet/contract/CA3MQTCWTTVEXDDJMHX6B5G2KDT73SGAD33PIOS3FJ2J2QOJZKIS7VYM) |
| USDC (Circle) | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |
| EURC (Circle) | [`CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ`](https://stellar.expert/explorer/testnet/contract/CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ) |
| Exchange rates (Reflector) | [`CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W`](https://stellar.expert/explorer/testnet/contract/CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W) |
| Rupee rate (MOCK) | [`CDIPJBDJZSN3YQUSQWKEL4ABEDG6NMLSGM2EG7EQE3SZL54SRV6WHX6B`](https://stellar.expert/explorer/testnet/contract/CDIPJBDJZSN3YQUSQWKEL4ABEDG6NMLSGM2EG7EQE3SZL54SRV6WHX6B) |
| Receivable notes, factory | [`CCIX4FAZGAIJZS7V6CZ3MCSB7UECTKMLMZZL7IZ4UQFCWJ73DOXIQS2C`](https://stellar.expert/explorer/testnet/contract/CCIX4FAZGAIJZS7V6CZ3MCSB7UECTKMLMZZL7IZ4UQFCWJ73DOXIQS2C) |
| Invoice vault | [`CA4YZWX2MW4IUPRXNUIH7TYEXPF4AAVLIJCU4U72C3NQRXNH3F55PH63`](https://stellar.expert/explorer/testnet/contract/CA4YZWX2MW4IUPRXNUIH7TYEXPF4AAVLIJCU4U72C3NQRXNH3F55PH63) |
| Agent account (spending limit) | [`CDD3XJJG7ZPKEF54KKWO7FJAHPOLJ626MDS5ECRVEVX3CDAOBK6QNRRM`](https://stellar.expert/explorer/testnet/contract/CDD3XJJG7ZPKEF54KKWO7FJAHPOLJ626MDS5ECRVEVX3CDAOBK6QNRRM) |
| Post-quantum account (ML-DSA-44) | [`CBOIWBM66WDVLKZGRSCZWHPRQEVFHHT5KUWWZWDFCJXGIWXH5XYJVCKG`](https://stellar.expert/explorer/testnet/contract/CBOIWBM66WDVLKZGRSCZWHPRQEVFHHT5KUWWZWDFCJXGIWXH5XYJVCKG) |
| Payment passport | [`CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W`](https://stellar.expert/explorer/testnet/contract/CCGHB54OUN2VCYJP4FCJL2TNUER7DBVDNGPSXUT2TDKFO37FDEHV4M7W) |
| Cover pool | [`CA2RTGJ4OCILALUAE65CJXN7Y7BWLSAO4M2URZAIUSA5JVML4KFP25FG`](https://stellar.expert/explorer/testnet/contract/CA2RTGJ4OCILALUAE65CJXN7Y7BWLSAO4M2URZAIUSA5JVML4KFP25FG) |

Registry Wasm SHA-256: `2fdfb9528b310a5a4ac709147ad1ee7742544ae706d18a799b01fdd294eb2d71`

This is version 2. It replaced `873a566cd834d7b45e1e9bffd985d5fee08f98802098a4aaaddd4bf6c489faed` through the contract's own governance: two of three keys proposed it ([ff8e70b0](https://stellar.expert/explorer/testnet/tx/ff8e70b01da0816ff71aa54f6ef219927b9d7906d28a61d970ff071136306d23); on testnet this project holds all three), and it was carried out after two days in public ([962f9137](https://stellar.expert/explorer/testnet/tx/962f913784a2e0d64ffc9c5118a2e7bd664ab95189f9619cbb6d131a1d6496e7)).

On the Stellar Registry the contract is [`unverified/pledge`](https://testnet.rgstry.xyz/contracts/unverified/pledge) ([52adafa5](https://stellar.expert/explorer/testnet/tx/52adafa509d10f66c0ac34533ddd9e560d186216facfc517f79936cc9b0084f5)) and its code is [`unverified/pledge-registry`](https://testnet.rgstry.xyz/wasms/unverified/pledge-registry) 1.0.0 ([5e02f91e](https://stellar.expert/explorer/testnet/tx/5e02f91e07d38f236c76bb51b3b3c5494066437a7467fbaf9b03f17580613110)).
<!-- /numbers -->

## What is simulated

| Part | What happens here |
|---|---|
| Link between account and tax number | MOCK. A demo key approves it, and only for numbers that cannot exist |
| Invoices made on the site | Synthetic, signed with a TEST key. The contract marks each such record |
| Rupee exchange rate | MOCK, a fixed rate. The testnet oracle has no rupee price. Real and euro rates are live |
| The seller on the financier page | A demo account, so that one person can try that side alone |
| Withdrawals | A public TEST ANCHOR. No bank is contacted |
| Example pool | EXAMPLE, written for this project |
| Money | Circle's testnet USDC, without value |

The signature check itself is real. The contract holds the public keys that India's e-invoice portal publishes, and the
sample invoice on the home page was signed with one of them.

## Limits

- It protects only financiers who check it.
- One sale can be registered once for each kind of proof, for example as a signed QR code and again as a buyer's
  confirmation. Where the country signs its invoices, a financier should accept only level 3.
- At levels 2 and 0, the amount and the buyer are the seller's word.
- A signed QR code stays valid after its invoice is cancelled at the tax office. The contract cannot see that. It waits
  24 hours, the time in which India allows a cancellation.
- Two companies that collude can still get a signed invoice for a sale that never happened.
- Checking a signature on-chain publishes the invoice's contents. Use test invoices. [How a real register would keep them
  private](docs/mainnet.md#4-privacy)
- On testnet, this project holds every key that governs the contract. A real register would share them out.
- Passkeys were tested with simulated devices, not yet with a range of real phones.
- The contracts are not audited.

## Security

<!-- numbers:checks -->
175 contract tests, 92 tests of the packages and services, and 38 browser tests. 96.79% of the contract’s lines are covered. 10,000 random operation sequences broke no invariant. The fuzzer found no crash in 15,637 runs of contract operations, 17,335 of whole documents and 2,343,769 of the parsers alone.
<!-- /numbers -->

[Invariants](docs/invariants.md) · [Threat model](docs/threat-model.md) · [Design decisions](docs/design-decisions.md)

## More

[Evaluation](docs/evaluation.md) · [Integration guide](docs/integrate.md) · [Market](docs/market.md) ·
[Before real money](docs/mainnet.md) ·
[Facts checked before building](docs/discovery.md) · [Gate results](docs/progress.md)

## License

MIT
