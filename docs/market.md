# Who needs this

A factor buys an unpaid invoice and collects from the buyer later. Two questions decide whether that is safe: is the
invoice real, and has someone else already bought it? The factor cannot answer the second one alone, because only the
other factors know.

## How big

- **The world.** Factors bought €4,039 billion of invoices in 2025, 3.7% more than in 2024, according to the industry
  body's figures as [reported in September 2026](https://www.abfjournal.com/factorings-quiet-resurgence/).
- **India.** Financing through the regulated receivables platforms grew from Rs 0.8 lakh crore in FY23 to Rs 3.5 lakh
  crore in FY26, and one advisory firm expects Rs 8-10 lakh crore a year by FY30
  ([November 2026](https://investmentguruindia.com/newsdetail/annual-treds-financing-expected-to-reach-rs-8-10-lakh-crore-by-fy30-careedge-advisory799292)).
  The FY30 figure is a projection.

Each of these invoices could be sold twice by a seller who wanted to. The regulator sees it the same way: India's central bank
orders factors to tell banks which debts they have bought, so that nobody [finances one twice](https://www.rbi.org.in/scripts/BS_ViewMasDirections.aspx?id=12931)
(paragraph 52).

## What happens without a shared answer

First Brands, a US maker of car parts, filed for bankruptcy on 28 September 2025 with about
[$2.3 billion in factoring liabilities](https://www.willkie.com/publications/2026/01/first-brands-how-to-avoid-being-two-timed-by-your-collateral).
US prosecutors describe one invoice for $8,976.24 that was sold to one factor as $17,826.26 and three days later to
another as [$463,734.92](https://www.truckpartsandservice.com/business/finance/article/15820570/prosecutors-reveal-details-of-multibillion-dollar-fraud-at-first-brands).
These are allegations.

That single example contains both faults that PLEDGE stops: an amount above the real one, and a second sale. The
contract test [`first_brands.rs`](../contracts/registry/tests/first_brands.rs) replays it.

No government signs invoices in the United States, so there the buyer's own signature has to do the work. Each of these
factors would have asked for an invoice that the buyer confirmed. The buyer confirms one invoice number at one amount, and
the register takes it once. It would not have helped a factor who bought without asking.

## Registers are becoming law

- **India.** The licensed platforms, three at the time, have [checked each other's invoices since 2018](https://www.gtreview.com/news/fintech/blockchain-solution-to-prevent-trade-finance-fraud-goes-live-in-india/),
  so that one invoice is not financed on two of them. A private company runs that check and now sells it to other lenders too. [Every factor](https://prsindia.org/files/bills_acts/bills_parliament/2020/The%20Factoring%20Regulation%20%28Amendment%29%20Act,%202021.pdf)
  has to register what it buys with a central registry, and since June 2026
  [platforms that auction trade receivables](https://www.corplawupdates.in/updates/rbi-master-direction-trade-receivables-discounting-system-treds-2026)
  must file each assignment there. [Anyone may search it](https://www.advocatekhoj.com/library/bareacts/factoring2011/20.php) for a fee.
- **Brazil.** Registered electronic invoices become mandatory for credit
  [in phases from mid-2027](https://www.infomoney.com.br/business/duplicata-escritural-promete-destravar-r-11-trilhoes-em-credito-empresarial/),
  starting with large companies.

So the idea of a shared list is not new, and the people who know this trade best already use one. A lender in India should search the
central registry too, because that is where the other factors file. What is different here is when the answer comes.

**A filing is made after the sale, and the days in between are the gap.** A committee of India's central bank wrote in 2019 that filing an invoice took
[about 30 days](https://rbi.org.in/Scripts/PublicationReportDetails.aspx?ID=924) (paragraph 7.6.2), and that it could be financed twice in that time.
Since 2022 the platforms have [ten days](https://rbi.org.in/Scripts/NotificationUser.aspx?Id=12223&Mode=0). A filing shows who bought an invoice, and does not
stop a second lender from paying for it meanwhile. In this register the check and the payment are one transaction, so the gap is gone.
None of the registers above works that way, as far as we found, and we found no way for a smart contract to ask them. If you know
of one, [please tell us](https://github.com/Prashant-thakur77/pledge/issues).

**A shared list has to keep customers private.** The same platforms shared a list in 2018 only after it could not show one of them
[the customers of another](https://www.gtreview.com/news/digital-trade/blockchain-solution-to-prevent-trade-finance-fraud-goes-live-in-india/),
according to the company that built it. Lenders and sellers compete, and a customer list is worth a lot to a rival. That is why this register
also takes [a proof in place of the invoice](privacy.md).

## The first user

**A fund that buys invoices of Indian companies and pays them in USDC.** India's licensed platforms check each other,
and a foreign fund that pays in stablecoins is not one of them. It can search the central registry for a fee, and learns what others have
filed by then. Yet a company with more than Rs 5 crore of yearly sales
must already get a government signature on
[every business and export invoice](https://tallysolutions.com/accounting/e-invoicing-rules-in-india/). So this fund can
use the strongest check from the first day, without asking anyone else to join.

Nobody outside this project uses PLEDGE yet. It runs on testnet, and no lender has tested it for us.

### Is such a fund allowed to buy these invoices?

There is a described way, as far as we can read it without a lawyer. Platforms in GIFT City, India's international financial centre, may take on
financiers that are not Indian factors. The [rules](https://ifsca.gov.in/Document/Legal/itfs-circular-23-12-202424122024120306.pdf) (clause 12) ask for
a company that does factoring and has at least 5 million US dollars of capital. Deals are settled in a listed foreign currency such as the dollar, and the list
we read has no stablecoin. Such a fund can use the register today by its second route: it takes the invoice here, and pays by bank.
Whether it may also buy directly from an Indian exporter, without a platform or an Indian factor, we could not find in writing.

### Can the seller receive USDC?

We do not know, and it has to be settled before the first real invoice. We found no rule that lets an Indian company take an
advance in a stablecoin, and we have not asked a lawyer. The careful way is that the fund pays USDC to a licensed payment company,
which pays the seller in rupees. The register allows it: the account that sells can belong to such a company, and the
[withdraw page](https://pledge.prashantthakur.dev/withdraw) shows the step from USDC to a bank with a test anchor.

There is also a way in which the seller never touches a stablecoin. It names the fund in the offer, the fund takes the invoice in the
register, and the money goes by bank. The [financier desk](https://pledge.prashantthakur.dev/factor) has this route, and on testnet it
works today. The register then knows that the invoice is taken, and not whether the fund paid, so the seller has to
[trust the fund it names](threat-model.md#what-remains).

After that:

| User | What they do today | What changes |
|---|---|---|
| A financing contract on Stellar | Trusts the document that the seller uploads | One call, `lock`, before it pays. The transaction fails if the invoice is taken |
| A program that underwrites loans | Needs an account and a contract with a data vendor | Pays for each check, without an account |
| An exporter in India or Brazil | Is turned away, or pays for the lender's doubt | Shows an invoice that the lender can verify |

## Why lenders would join before everyone else has

A register is worth most when every lender uses it, which is a hard start. PLEDGE is useful to the first one:

1. **The signature check needs no other lender.** A forged or altered Indian e-invoice fails for the first user too, and
   [a pile of them](https://pledge.prashantthakur.dev/check) can be checked in the browser.
2. **A claim protects the lender who makes it.** The buyer's payment goes through the contract to the owner on record.
3. **The exposure total** shows how much a seller already owes on weakly proven invoices that were financed here.

## Who pays

Checks are the product. A single lookup is free, so that a seller or a small lender can always ask. A program that wants
proof level, size and exposure pays for each answer. The contract itself takes no fee and holds no money.

<!-- numbers:market_cost -->
On testnet, registering a signed Indian invoice cost 0.059 XLM in network fees and claiming it for a financier 0.007 XLM. A paid check costs 0.001 USDC; the agent that bought 25 of them spent 0 XLM, because the payment service paid the network fee.
<!-- /numbers -->

## How a lender can start

**Today, on its own computer.** Drop a month of Indian e-invoices, as PDFs or photos, into [the pile check](https://pledge.prashantthakur.dev/check). It
says which signatures are genuine, which amounts were changed and which invoices came in twice. The files stay in the browser, and nobody has to sign
anything. A lender learns from its own papers whether it has this problem.

**Then beside its own process.** The lender goes on paying by bank, and also takes each invoice in the register, which never touches the money. After a few
weeks it can count how often the register would have refused what its own checks let through. This needs the changes below first, because
testnet is public and its records are worth nothing.

**Then as a condition of payment.** One call, in the transaction that pays.

## What would have to change for real use

Before the second step:

- A verification provider that links accounts to tax numbers. On testnet a MOCK binder does this.
- Audited contracts, and stewards from more than one organisation.
- An audit of the [private way to register an invoice](privacy.md), which hides the buyer.
- The public keys of the private invoice portals, so that no genuine invoice is turned away.

Before the third:

- Legal advice in each country on whether a record here counts as notice of an assignment, and on how the seller may be paid.
- A search of the central registry beside this one, for invoices sold before the lender joined or to lenders who have not.
- The buyer's confirmation as a normal step before paying, because a signed invoice does not show that the buyer agreed.
- A second lender. The first one gets the signature check and its own duplicates; the refusal of another lender's invoice needs both.
