# What is built around the register

The register does one thing: it lets one financier take an invoice, once. These are separate contracts and programs that
use it. Each works without the others, and none of them needed a change to the register. If you have three minutes, spend
them on the register; this page is for the rest.

| Piece | What it is for | Try it |
|---|---|---|
| [Private registration](privacy.md) | Register an invoice without showing who the buyer is | `node eval/private_check.ts testnet` |
| [Vault](notes-and-vault.md#the-invoice-vault) | Many people fund invoices together, under rules nobody can change | [Market page](https://pledge.prashantthakur.dev/market), [seller desk](https://pledge.prashantthakur.dev/seller) |
| [Notes](notes-and-vault.md#receivable-notes) | A financier sells a held invoice in pieces | [Financier desk](https://pledge.prashantthakur.dev/factor) |
| [Payment passport](cover.md#the-passport) | Whether each buyer paid its financed invoices by the due date | [Explorer](https://pledge.prashantthakur.dev/explorer) |
| [Cover pool](cover.md#the-cover-pool) | Insure an invoice at a price set by the buyer's record | [Financier desk](https://pledge.prashantthakur.dev/factor), [premium sums](https://pledge.prashantthakur.dev/market#price) |
| [Price guard](#price-guard) | One euro price that several oracles have to agree on | `node eval/price_guard_check.ts testnet` |
| [Local-currency payment](soroswap.md) | A buyer pays in its own money, the financier gets USDC, in one transaction | `node eval/soroswap_check.ts testnet` |
| [Notes on an exchange](soroswap.md) | A price for an invoice before it is due | The same run |
| [Agent account](accounts.md) | A program pays for checks within a daily limit that it cannot raise | `node eval/accounts_check.ts testnet` |
| [Post-quantum account](accounts.md) | A buyer confirms an invoice with an ML-DSA-44 signature | The same run |
| [Paid check](integrate.md) | Any program buys one answer over HTTP, without an account | `pnpm agent` |
| [Clerk with one permission](auth.md) | An employee may confirm invoices and do nothing else | `node eval/clerk_check.ts local` |

## Price guard

[`contracts/price-guard`](../contracts/price-guard/src/lib.rs). The register converts an invoice's currency to USDC before it
caps the advance, so a wrong exchange rate would raise the cap. With one oracle, one mistake is enough.

The guard answers in the same form as an oracle (SEP-40), so any contract that reads one can read the guard instead. It asks
every source it was given, leaves out those that fail or are too old, and answers with the median. It gives **no price** when
fewer than two different providers are left, or when the highest and the lowest price are too far apart. The register then
refuses to finance, which is a pause and not a loss. Its rules were fixed when it was made, and it has no administrator.

<!-- numbers:price_guard -->
| Source | Dollars for a euro | Age |
| --- | --- | --- |
| Reflector, exchange rates, EUR | 1.0678 | 76 seconds |
| Reflector, crypto exchanges, EURC | 1.0674 | 76 seconds |
| Chainlink, EURC / USD | 1.0682 | 21 hours |

Read on testnet on 2026-12-24 08:36 UTC. The sources were 0.08% apart, and the guard answered 1.0678. A second guard had one more source, a MOCK set by hand to twice the price: it gave no price. Reading the guard took 4,192,638 instructions. The guard is [`CDRACADGYO57U7CMQCIAXMXUUFGWFJGFRYTDTFOETNECL2FTXNO2DWJV`](https://stellar.expert/explorer/testnet/contract/CDRACADGYO57U7CMQCIAXMXUUFGWFJGFRYTDTFOETNECL2FTXNO2DWJV).

The register on testnet still reads one oracle for euros, and will read the guard. It is proposed ([d9847e53](https://stellar.expert/explorer/testnet/tx/d9847e53e9a105d3d6f3cb660879f92f21b3fab67c5eff3f021db2f26e48dd00)), waits two days in public like every change, and can run from 2026-12-26 08:33 UTC.
<!-- /numbers -->
