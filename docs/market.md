# Who needs this

A factor buys an unpaid invoice and collects from the buyer later. Two questions decide whether that is safe: is the
invoice real, and has someone else already bought it? The factor cannot answer the second one alone, because only the
other factors know.

## How big

- **The world.** Factors bought €4,039 billion of invoices in 2025, 3.7% more than in 2024, according to the industry
  body's figures as [reported in September 2026](https://www.abfjournal.com/factorings-quiet-resurgence/).
- **India.** Financing through the regulated receivables platforms grew from Rs 0.8 lakh crore in FY23 to Rs 3.5 lakh
  crore in FY26 ([November 2026](https://investmentguruindia.com/newsdetail/annual-treds-financing-expected-to-reach-rs-8-10-lakh-crore-by-fy30-careedge-advisory799292)).
  Those platforms already compare their invoices with each other, so this shows how fast the trade grows and is not our market.
- **Our first market** is much smaller: [20.57 million US dollars in one quarter](#the-first-user).

The regulator sees the risk the same way: India's central bank orders factors to tell banks which debts they have bought, so that nobody
[finances one twice](https://www.rbi.org.in/scripts/BS_ViewMasDirections.aspx?id=12931) (paragraph 52).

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

## Shared lists exist

- **India.** [Every factor](https://prsindia.org/files/bills_acts/bills_parliament/2020/The%20Factoring%20Regulation%20%28Amendment%29%20Act,%202021.pdf)
  has to register what it buys with a central registry. Since January 2022 the licensed platforms file there for the factors, within
  [ten days](https://rbi.org.in/Scripts/NotificationUser.aspx?Id=12223&Mode=0) of the sale. GIFT City has
  [rules of its own](https://ifsca.gov.in/Document/Legal/consolidated-ifsca-registration-of-factors-and-registration-of-assignement-of-receivables-13032025103225.pdf)
  with the same ten days (regulation 6) for this kind of platform. They define the platforms for exports separately, and we found no deadline that names those.
  [Anyone may search it](https://www.advocatekhoj.com/library/bareacts/factoring2011/20.php) for a fee.
- **Private checks.** The licensed platforms, three at the time, have
  [compared their invoices since 2018](https://www.gtreview.com/news/fintech/blockchain-solution-to-prevent-trade-finance-fraud-goes-live-in-india/).
  The company that runs that check sells it to other lenders too; a state-owned lender
  [started using it in 2026](https://thepaypers.com/fintech/news/sidbi-deploys-monetagos-secure-financing-for-msme-loans).
  Since 2022 banks in other countries [can ask it too](https://businesswire.com/news/home/20221026005617/en/SWIFT-and-MonetaGo-deliver-major-milestone-in-fight-against-trade-finance-fraud),
  over the network they already use for payment messages. It helps the lenders who sign up to it.
- **Singapore.** Banks there built [a shared registry](https://abs.org.sg/docs/library/tfr-faqs-12sep23.pdf) to find trades that more than one of them
  finances. A bank asks it when a customer applies. It answers the participating banks in Singapore, for transactions above a set amount.
- **Brazil.** Registered electronic invoices become mandatory for credit
  [in phases from mid-2027](https://www.infomoney.com.br/business/duplicata-escritural-promete-destravar-r-11-trilhoes-em-credito-empresarial/),
  starting with large companies.

So the idea of a shared list is not new, and the people who know this trade best already use one. A lender in India should search the
central registry too, because that is where the other factors file. What is different here is that the answer and the payment can be one step, and
that any lender may use it.

**A filing is made after the sale, and the days in between are the gap.** A committee of India's central bank wrote in 2019 that filing an invoice took
[about 30 days](https://rbi.org.in/Scripts/PublicationReportDetails.aspx?ID=924) (section 7.6), and that it could be financed twice in that time.
The ten days of 2022 made the gap smaller. A filing shows who bought an invoice, and does not stop a second lender from paying for it meanwhile.
In this register the second lender is refused before its money moves. A lender who pays in USDC checks and pays in one transaction. A lender who pays
by bank takes the invoice first, and pays after that.

**A question and a payment are two steps.** The registry in Singapore and the private checks can answer before a lender pays, and that is much better than a
filing. The lender still pays afterwards, in another system. As far as we found, none of them makes the answer part of the payment, and we found no way for a smart contract
to ask them. If you know of one, [please tell us](https://github.com/Prashant-thakur77/pledge/issues).

**A shared list has to keep customers private.** The same platforms shared a list in 2018 only after it could not show one of them
[the customers of another](https://www.gtreview.com/news/digital-trade/blockchain-solution-to-prevent-trade-finance-fraud-goes-live-in-india/),
according to the company that built it. Lenders and sellers compete, and a customer list is worth a lot to a rival. That is why this register
also takes [a proof in place of the invoice](privacy.md).

## The first user

**Lenders abroad who finance exporters in India.** GIFT City, India's international financial centre, has four licensed platforms where
lenders from other countries finance trade invoices. The regulator publishes how much
([bulletin for July to September 2026](https://ifsca.gov.in/Document/IFSCA_Bulletin.pdf), tables 62 to 64):

<!-- numbers:gift_city -->
| Where the lender is from | Active lenders | Deals | Financed, million US dollars |
| --- | --- | --- | --- |
| Singapore | 4 | 468 | 11.23 |
| Netherlands | 1 | 24 | 6.18 |
| United States | 1 | 18 | 1.50 |
| India | 4 | 15 | 1.40 |
| Hong Kong | 1 | 1 | 0.26 |
| **Together** | **11** | **526** | **20.57** |
<!-- /numbers -->

Seven of the eleven are from abroad, and 93% of the money was theirs. The platforms count 228 exporters and 187 importers. Everything financed there
since the start grew from 73.91 to 147.49 million US dollars in a year. That is a small market. It is a good first one for four reasons:

- The lenders sit in five countries, and the rules of the platforms do not make them compare invoices. In Singapore, where four of them are from, the banks found this risk
  large enough to build [a registry of their own](#shared-lists-exist). It covers the banks that take part there.
- They are few enough to talk to one by one.
- India's tax authority signs [the business and export invoices](https://tallysolutions.com/accounting/e-invoicing-rules-in-india/) of most companies with more than
  Rs 5 crore of yearly sales, so the first lender can check a signature without asking anyone else to join.
- They pay by bank, in a currency such as the dollar. The register works with that: the lender
  [takes the invoice here first](https://pledge.prashantthakur.dev/factor), then pays. The money never passes through PLEDGE.

Nobody outside this project uses PLEDGE yet. It runs on testnet, and no lender has tested it for us.

### What does not fit yet

- **The signature does not name a buyer outside India.** The tax portal writes the same three letters for every buyer without an Indian tax number. So for an
  export the signature proves the seller, the date, the document and the amount in rupees, and not who has to pay. The lender still asks the buyer, and
  PLEDGE prints [a letter for that](https://pledge.prashantthakur.dev/notice).
- **We do not know what each platform checks by itself.** Their [rules](https://ifsca.gov.in/Document/Legal/itfs_revised_framework_updated_as_on_april_11_202511042025065019.pdf)
  (version of April 2025) do not mention a check for invoices that are financed twice. A platform may do one all the same.
- **Indian banks see part of it already.** They record each export in the central bank's system, EDPMS, and close the entry when the money for it has
  arrived ([regulations 4 and 18](https://www.rbi.org.in/Scripts/BS_ViewMasDirections.aspx?id=13277), in force since October 2026). So an export that
  nobody pays for stays open there. The regulations do not mention a check for invoices that are financed twice, or a way for a lender abroad to
  look. A bank may notice one all the same.
- **A platform may have to connect us.** A lender on such a platform sees the invoice there. Taking it in the register as well is one step more, until a platform does it.

### Who may lend there

As far as we can read it without a lawyer: a company that does factoring, with at least 5 million US dollars of capital and at least 5 million in loans or
managed assets, may join a platform (clause 12 of the rules above). A factor registered in GIFT City may also
[deal with the seller directly](https://ifsca.gov.in/Document/Legal/consolidated-ifsca-registration-of-factors-and-registration-of-assignement-of-receivables-13032025103225.pdf)
(regulation 5). Deals are settled in a listed foreign currency, and the list we read has no stablecoin.

### And lenders who pay in USDC

They get the most: the check and the payment are one transaction, so nobody fits in between. For a seller in India one question is open. We found no rule
that lets an Indian company take an advance in a stablecoin, and we have not asked a lawyer. The careful way is that the lender pays USDC to a licensed
payment company outside India, and the seller gets ordinary money. One payment company
[announced a pilot](https://www.tribuneindia.com/news/business/xflow-becomes-the-first-cross-border-payments-platform-to-bring-compliant-stablecoin-acceptance-to-indian-businesses-2-2/)
of that kind in May 2026; this is its own press release. The register allows it: the account that sells can belong to such a company, and the
[withdraw page](https://pledge.prashantthakur.dev/withdraw) shows the step from USDC to a bank with a test anchor.

A lender who pays by bank has to know one thing. The register then says that the invoice is taken, and not whether the lender paid, so the seller has to
[trust the lender it names](threat-model.md#what-remains).

After that:

| User | What they do today | What changes |
|---|---|---|
| A financing contract on Stellar | Trusts the document that the seller uploads | One call, `lock`, before it pays. The transaction fails if the invoice is taken |
| A program that underwrites loans | Needs an account and a contract with a data vendor | Pays for each check, without an account |
| An exporter in India or Brazil | Is turned away, or pays for the lender's doubt | Shows an invoice that the lender can verify |

## Why lenders would join before everyone else has

A register is worth most when every lender uses it, which is a hard start. PLEDGE is useful to the first one:

1. **The signature check needs no other lender.** A forged or altered Indian e-invoice fails for the first user too, and
   [a pile of them](https://pledge.prashantthakur.dev/check) can be checked in the browser. The government has
   [a free phone app](https://apps.apple.com/us/app/id6758376586) that checks a QR code with the camera, also for private portals, whose keys
   PLEDGE does not hold. It is enough for one invoice. The pile check reads a month of files at once and also finds copies and changed amounts.
2. **A claim protects the lender who makes it.** The buyer's payment goes through the contract to the owner on record.
3. **The exposure total** shows how much a seller already owes on weakly proven invoices that were financed here.

## Why not a database?

A database can say that an invoice is free. It cannot stop you from paying for one that was sold a second ago. Here the payment itself takes the invoice:
in our [races](https://pledge.prashantthakur.dev/twice#race) 20 lenders paid for one invoice at once, one was accepted, and the other 19 kept their money.
Lenders who compete can all write to it, and none of them runs it. On testnet this project still holds every governing key, and new code, keys and settings wait two days in public. Only taking a key away is immediate.
A lender who pays by bank gets one part of this: one invoice, one lender. The register does not see that money.

## Who pays

Nobody yet. A single lookup is free, so that a seller or a small lender can always ask, and the contract takes no fee and holds no money. On testnet a program
can pay for a fuller answer: proof level, size and exposure. That price tests the payment, and is not a business.

<!-- numbers:market_deal -->
The 526 deals on the platforms of GIFT City that quarter were worth about 39,000 US dollars each. One invoice sold twice costs a lender about that much. To give an example, a fee of 10 US dollars on that many deals all year would bring about 21,040. That does not pay for a company. The first market can show that the register works, and larger lending has to follow.
<!-- /numbers -->

So the lender is the one to charge, with a small fee for each invoice it takes, because that is the moment it is protected. Asking should stay free. This is
what we would try first. No lender has agreed to a price.

<!-- numbers:market_cost -->
On testnet, registering a signed Indian invoice cost 0.059 XLM in network fees and claiming it for a financier 0.007 XLM. A paid check costs 0.001 USDC; the agent that bought 25 of them spent 0 XLM, because the payment service paid the network fee.
<!-- /numbers -->

## What would stop it

- **One lender is not enough.** A register with one lender refuses nobody else's invoice. The signature check and the lender's own duplicates have to be worth
  the first step.
- **A record here is not a legal filing.** Which one counts, if a record here and a filing in the central registry name different lenders, is a question for a
  lawyer. A lender should file there as well.
- **A private check may get there first.** It already covers India's platforms. This register is open to any lender and any contract, and in USDC the refusal
  stops the payment itself.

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
