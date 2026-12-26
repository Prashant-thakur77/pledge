# Design decisions

**1. The government's RSA signature is checked natively in the contract.** The gate was 60% of the
per-transaction instruction limit. The measured cost, in `eval/results/rs256_cost.json`, is under a tenth of the
limit, so neither a zero-knowledge proof nor an attestor is needed.

**2. `crypto-bigint` does the arithmetic on-chain.** A hand-written 32-bit routine uses about a fifth less CPU. It
stays in the repository as an independent implementation for differential tests, but a maintained library is worth
more than the saving.

**3. Parsing is strict and allocation-free.** Non-canonical base64, duplicate keys, nested values and escaped keys
are rejected, so one document has one meaning.

**4. `contracts/crypto` is its own crate.** The registry and the benchmark share it without linking each other's
entry points.

**5. A pledge needs the seller's consent.** If only the financier signed, anyone could take over an invoice with an
advance of one stroop. The seller first records an *ask* (token, minimum advance, expiry and optionally one
financier). `pledge` and `lock` must satisfy it.

**6. Identifiers are bound to accounts by a separate binder role.** Holding a QR code does not prove who the seller
is, because the buyer holds it too. The binder is the place for a KYC provider. On testnet it is a MOCK that
approves demo identifiers.

**7. Key validity is judged at the invoice's date.** Government keys rotate, and an invoice signed last year stays
genuine. Revoking a key blocks every new registration under it.

**8. The amount owed is fixed in tokens when the invoice is pledged.** The financier and buyer then settle in the
token of the advance, and later rate moves do not change who owes what.

**9. `release` is final.** It means the debt was settled elsewhere. Allowing a second pledge after a release would
reopen double financing. A financier who wants out sells the position with `transfer_pledge`.

**10. Payments are not routed through muxed addresses.** A muxed identifier is invisible to the receiving
contract, so payments go through `pay`.

**11. The registry holds no funds.** There is no pool and no token. Transfers go from financier to seller and from
buyer to financier.

**12. Registering a signed QR code publishes its contents.** Checking the signature on-chain requires the signed
text, so the GSTINs, document number and value are visible in the transaction. Only published samples and
synthetic invoices are used here. Stored records hold hashes only.

**13. Writes do not renew rent.** Renewing the 93 KB contract on each call would have cost hundreds of XLM on testnet.
It is not needed for safety, because an archived record is restored and never forgotten. `bump` is there for anyone
who wants a record live for longer.

**14. The invoice data is pseudonymised, not just hashed.** A hashed access key could not be run through the contract.
Each key is rebuilt around a derived issuer number with a correct check digit. The secret behind the derivation
is not published.

**15. Document previews live in the SDK.** A separate package of adapter mirrors would have had one consumer.

**16. One service in place of three.** The index, the check API and the fee relay share one small HTTP app. It runs as
a Cloudflare Worker with D1 and on one machine with SQLite, from the same code.

**17. The index rebuilds an invoice from all its events.** It never adds to a stored total. Reading a page of events
twice, or from two workers at once, gives the same record.

**18. A refused call is logged only after the service reproduces it.** Simulation stops a refused call before it
reaches the ledger, so there is no transaction to point to. Visitors report the call, and the service asks the
contract again before it counts it.

**19. Every kind of account sends calls the same way.** A passkey, a test key and a browser wallet each sign an
authorization entry, and the relay pays the fee. The relay can refuse a call but cannot change what was signed.

**20. The demo binder only links identifiers that cannot exist.** It accepts Indian numbers with state code 00 and
Brazilian numbers with wrong check digits. Nobody can use the demo to claim a real company.

**21. Each desk keeps its own account.** Seller, financier and buyer are separate people, so one browser holds a
separate account for each. Otherwise a visitor would finance their own invoice without noticing.

**22. The home page asks the live contract.** Changing a character and replaying a double sale both run as
simulations on the deployed contract. Nothing is scripted, and a visitor needs no account.

**23. Passkey accounts sign in to the anchor with SEP-45.** SEP-10 only works for classic accounts. Other wallets use
SEP-10. The memo of a withdrawal travels as a muxed destination, because a contract account cannot add a memo.

**24. `pnpm demo` needs no Rust.** Without a local build it fetches the contract code that testnet runs.

**25. The paid check returns ranges.** A financier learns whether an invoice is free, how well it is proven, and the
size of the invoice and of the seller's other debts as a range. The exact figures stay in the contract's records.

**26. The underwriter follows written rules.** It is a program with a budget, not a language model, so the same facts
always give the same decision. Its owner sets one limit for checks and another for advances.

**27. Payments for checks run on testnet only.** The public payment facilitator does not know a local network.

**28. The integration example shares no code with the register.** It declares the two functions it calls, as an outside
team would. It pays the seller named in the record, because a caller could name someone else.

**29. The site and the service are one Worker.** Static pages, the check API, the fee relay and the index share an
address, so the browser needs no cross-origin rules and a visitor's first page makes no second connection.

**30. A reader waits at most 2.5 seconds for the index.** After that the service answers from what it has stored and
finishes reading the new events in the background.

**31. A clerk gets a rule, not a key.** A company's passkey account can allow a second key to call the register and
nothing else. Such a rule is safe on an account that only confirms debts. It is unsafe on one that also sells or owns
invoices, because those calls move value through the same contract.

**32. The Stellar Registry entry points to the code that already runs.** Publishing the full Wasm again failed on
testnet, so the entry was published by hash. The hash on the registry is the hash of the deployed contract.

**33. A test answer must be as new as the last change.** Testnet is served by several machines, and some are a ledger
behind. The long runs record the ledger of every answer and ask again when it is older than their own last transaction.

**34. The ledger answers when the index cannot be written.** The hosted database accepts a fixed number of writes a day.
Past that limit the service reads newer events from the network for each answer, so new invoices still appear. Test money
and refusals do not need the database either.

**35. Version 2 of the contract goes through its own governance.** A review found four gaps: one proposal could remove the
waiting period for the next, a dispute could last for ever, the public total left out level 2, and the new Brazilian company
numbers with letters were refused. The registry keeps its address. The change waits two days in public like any other, so
`deployments/testnet.json` names the code that runs and the code that waits.

**36. Old invoices keep their accounting.** Version 1 did not add level 2 invoices to the public total, so version 2 marks
the ones that it adds and subtracts only those. Disputes from version 1 have no date and wait for the arbiter.

**37. A buyer has one dispute for each invoice.** The seller names the buyer at levels 2 and 0, and could name a friend who
disputes again and again. The contract never forces a buyer to pay, so the limit costs an honest buyer nothing.

**38. The site looks like the paper it replaces.** Invoices are traded on stamp paper, counterfoils and ledgers, so the
site uses them: a warm paper ground, an engraved seal drawn from each record's key, and an invoice shown as a stub and a
slip joined by a perforation. One colour keeps one meaning: green for an invoice that is taken, red for a refusal, teal for
a check that passed. The red of a cloth ledger is used only for the fraud chapter.

**39. A record's seal comes from its key.** Every character of the key feeds the pattern, so a copy with one changed
character draws a visibly different seal. The seal is decoration with a meaning, never a proof: the contract is the proof.

**40. The hero is a real invoice.** The slip on the home page is the invoice from the recorded replay. Its amounts come from
`eval/results/replay.json`, and each state links to the transaction that happened on testnet.

**41. New markets go in new contracts.** Receivable notes and the vault call the registry like any other contract. The
registry is close to the size limit and changes only after two days in public, so new products sit beside it rather than
inside it.

**42. Contract accounts are shown where builders look.** The agent account and the post-quantum account are on the Build
page and the evidence page, not on a page of their own. Both are things another team would add to its own product, and
both have their testnet transactions next to them so the evidence page's ledger check covers them.

**43. A desk explains itself before sign-in.** Until an account is open, each desk lists what happens on it, in order,
beside the account card. A visitor can see the whole flow before choosing a passkey or a test key.

**44. Visitors use the vault and the notes from their own accounts.** The vault and the notes are on the desks, not only in
a recorded run. The relay pays fees for the vault's four calls, the notes factory's `issue`, and `transfer` and `redeem` on
a note, but only on a contract whose code hash equals the note code the factory deploys. Any other contract is refused.

**45. A record not yet indexed answers "pending", not "not found".** The explorer reads the database first. When a key is
missing there, the service asks the registry on chain. If the record exists, it answers 202 and the page waits for the
index, so a visitor who just registered an invoice never sees it reported as missing.

**46. The demo keeps working when an outside service fails.** Fees go through the outside relayer first. When it answers
with a server error or does not answer, the service pays from its own testnet key. A call the network refused is never
sent twice. Test accounts are made through the service, which asks the faucet up to three times. Totals and lists that
were answered before are kept at the edge, and are served, marked as stale, if the database fails.

**47. A payment record built only from readings of the register.** The register stores no payment time, and changing it
needs a governed upgrade. So the passport is a separate contract that anyone can ask to read an invoice: it records "paid
by the due date" only when it sees the invoice paid while the ledger clock is still before that date, and "overdue" only
when it sees it unpaid after. Nothing in the record rests on anyone's report. A payment first seen after the due date is
counted as "time unknown" rather than guessed.

**48. Cover takes the invoice over when it pays.** A claim pays the holder and moves the invoice to the pool with
`transfer_pledge` in one transaction, so a buyer who pays late pays the pool, and an underwriter is never paid twice for
one loss. The pool reads the passport through a declared client, as it reads the register, so neither contract's code is
linked into the other. A disputed invoice cannot be claimed: a dispute is about the goods, not the buyer's credit.

**49. The service shows the passport what changed.** The passport learns only what it is asked to read, so after each
sync the service reads the financed invoices whose state changed or whose due date passed. It follows the event table
with its own cursor into a small watch table, rather than scanning every record each run, because almost all financed
records are load tests and are left out. A due date counts as passed five minutes late, since ledger time trails the
clock. A reading that fails is tried again up to five times, and again whenever the invoice changes; the invoice that
falls due first is read first. The relay does not pay for anyone else's readings: they need no signature, so anyone could
repeat them at its cost.

**50. A short-dated demo invoice for trying a claim.** A real claim waits for a due date weeks away. The demo seller can
offer an invoice that falls due in three minutes, marked MOCK like the other demo helpers, so a visitor can take it,
insure it and claim in one visit. The desk opens the claim button twenty seconds after the contract would, because the
contract goes by ledger time and the browser's clock runs ahead of it.

**51. The premium is worked out in the browser with the contract's own steps.** The market page and the buyer desk show
a rate and a premium without asking the chain, so they repeat `rate_bps` and `price` from the cover pool: whole units of
0.0000001 USDC, cover rounded down, premium rounded up, the rate kept between the floor and the ceiling. A unit test
checks the copy against the recorded testnet run's rate, cover and premium, so a change to either side shows up as a
failing test. The explorer and the desk still ask the contract for the quote they act on.

**52. A guard over several oracles, instead of another oracle inside the register.** The register can compare its rate with a
second oracle, but each currency would need its own setting and its own rules. A separate contract that answers like an oracle
needs only a change of address, through the usual proposal and wait. It gives no price when its sources disagree, because a
paused market costs less than a wrong cap. It has no administrator, so nobody can swap a source quietly.

**53. The site and its service start with Node alone.** `pnpm start` serves the built site and passes API calls to the hosted
service. A reviewer without Docker or Rust can then run the real thing in two commands. `pnpm demo` stays for a network of
your own.

**54. The first cover pool, vault and passport were replaced, not patched.** They have no owner and no upgrade path, which is
the point of rules that nobody can change. When our review found ways to take depositors' money, the only honest fix was new
contracts at new addresses. The old addresses stay in `deployments/testnet.json`, and
[each fault is listed](cover.md#what-the-first-version-got-wrong) with the test that now covers it.

**55. Two prices for a share.** One price cannot be fair both to someone who arrives and to someone who leaves while invoices
are open. The vault and the pool price arrivals as if every buyer will pay, and departures as if some will not. The difference
stays with those who stay. This costs an honest depositor who comes and goes quickly a little, and takes away every gain
from good timing that we could find.

**56. Cover follows the money paid, not the amount written.** The first pool insured a share of the invoice. A company could
then finance its own large invoice for one unit of money and claim on the whole. The pool now insures a share of the advance,
which the register saw change hands.

**57. A buyer that nobody can look up is marked as such.** Version 2 gave every foreign buyer one common reference, so they all
shared one payment record, good or bad. Version 3 gives each a reference that starts with eight zero bytes and cannot be
matched to anyone. The pool counts all of them as one party, because a cheat could otherwise appear as a new buyer each time.

**58. No rule against paying oneself.** A company can finance its own invoice from a second account, and the ledger cannot tell.
A rule against one address on both sides would stop nobody and suggest a protection that is not there. The limits for one
buyer and one seller are what bounds the damage, and the documents say so.

**59. Private registration keeps the key.** The proof could have used a hidden key for each invoice, which hides more. Then the
same invoice could be registered once in private and once in public, and sold twice, which is the one thing the register must
prevent. So the key stays the hash of the invoice's reference number, and the amount stays public because the cap needs it.

**60. An UltraHonk proof checked by the register itself.** Groth16 proofs are smaller and cheaper to check, but need a setup
ceremony for this circuit, and whoever ran it alone could forge proofs. UltraHonk uses a public setup made by many people for any
circuit. The price is a larger proof and a larger contract, which still fits the network's limits
([measured](privacy.md#measured)). The verification key is part of the contract's code, so nobody can swap the circuit without
the two days of waiting.

**61. The service tidies up.** Covers and vault positions end only when somebody calls the contract. Every few minutes the
service calls it for those that can end, from its own testnet key. Anyone else could; the service only makes sure that
somebody does, so that visitors do not find the 64 places taken by finished invoices.

**62. One command compares our claims with the ledger.** Numbers in a document prove nothing by themselves. `pnpm verify` asks
Stellar's public servers, and not ours, whether the contracts, the signature check and every recorded transaction are as we
say. It uses no key, so a reader can run it before trusting anything else here.

**63. Silence is not a no.** "Not in the register" and "this buyer has no late payments" are answers that somebody may lend money
on. When the contract cannot be reached, the service answers 503 and says that it does not know, the site shows that sentence
and never an empty list or a zero, the paid check takes no payment, and the agent declines. `apps/web/e2e/faults.spec.ts` breaks
the storage, the service and the network one at a time and opens every page.

**64. One visitor cannot use the service up.** The free database allows a set number of reads and writes a day, the test money is
finite, and the relay pays fees from our key. So a list is found by an index and reads only what it shows, words in the address
that the service does not know change nothing, and totals are counted every two minutes at most. Requests and gifts are counted
for each network address, where a whole IPv6 block is one visitor. While the database is down, gifts go only to empty accounts and
stop while the treasury still has money. The relay takes a call without a signature only where the contract asks for none, and it
never signs as the payer. `services/api/test/abuse.test.ts` tries each of these.

**65. The demo treasury plays the buyers (MOCK).** The vault and the cover pool refuse small invoices once half of their 64 places
are taken, and nobody comes back in 60 days to pay a made-up invoice. After some thirty visitors the demo would have stopped. The
contracts are right to refuse, so the service pays the oldest demo invoices instead. The money goes back to the pools.

**66. Ask for the one number, not for the ledger.** A signature needs the number of the latest ledger. The library's usual call for
it answers with everything that the ledger holds, which the service and every visitor's browser then had to unpack. Both now ask
for the server's state, which carries the same number, and a browser test fails if any page goes back to the old call. The service
signs with the platform's own Ed25519, and a test compares its signatures with the library's byte for byte.

**67. Visitors can check an e-invoice of their own.** The contract holds the keys of India's two government portals, so it can
answer about real invoices and not only about our samples. A real one names two companies. So the browser asks Stellar's public
server directly, by simulation: our server never sees the code, and nothing reaches the ledger. The box says all of this before it
takes anything. Private invoice portals sign with keys that the contract does not hold, and it refuses their invoices.

**68. The pile check has one answer a row and never says "safe".** A lender's first question is about a hundred files, not one. The
browser reads them, checks each signature with the register's own rules, and asks the register about the genuine ones only. The
best answer is "genuine, and nobody has financed it here", because the register cannot know what was financed elsewhere. A file that could not
be read or an answer that did not come is a row of its own. The same list of cases tests the browser's rules and the contract's.

**69. The free check has five answers.** It first said "free" about any key that it did not know. An invoice that nobody registered
is not free, it is unknown, and those two lead to different next steps. So `not_registered` is an answer of its own.

**70. One lending app, with the register and without it.** A register that refuses its own second sale shows that the code works, and
not that it is needed. So one example contract runs four times: two copies go by their own list, as any app can, and two also
take the invoice in the register. A setting is the only difference, so the difference in what they pay has one cause. The copies without it still
read from the register that a government signed the invoice, because a comparison with careless lenders would prove nothing. The demo treasury (MOCK) refills
the apps.

**71. The guide's code is run, not only printed.** The two programs in the integration guide are files in `examples`. A test sells
an invoice to the contract, and a script copies both files into the guide, so what a reader copies is what was tested. The first draft
paid an address that the register's answer does not contain, and the test found it.

**72. The buyer can check the letter.** A financed invoice is worth little if its buyer still pays the seller. So the holder can print a
notice of assignment. A stranger's letter that says "pay us now" is also how invoice fraud works, so ours does not ask to be believed: it
gives the public record, the account that holds the invoice, and a code that opens the payment page, where the contract picks the receiver.
The register holds no names, so the holder types them, and they stay in the browser.

**73. The answer can be old, the payment cannot.** Any list of financed invoices has a gap between the question and the payment, and two
lenders can both be told "free" inside it. We did not make the answer faster. The payment itself takes the invoice, in one transaction, so
the gap has no effect. The race tests this with 20 accounts that all got a "free" answer before any of them paid. We checked the
balances and not only the refusals, because a refusal that still cost the lender its money would be worth nothing.

**74. A lender can pay by bank.** Many lenders cannot pay in USDC, and many sellers cannot take it. They can still sell an invoice only
once. So a financier whom the seller names in the offer may take the invoice and pay outside the ledger. The register cannot see that
money, and it says so everywhere: on the seller desk before the offer is signed, on the financier desk, and in the public record. An offer to
everyone cannot be taken this way.

**75. Sixty-four characters are an IRN until somebody says otherwise.** An Indian invoice number and a register key look the same. The
explorer first asked about both, and so it sent the bare IRN of whoever typed one, although the page promised to send only a hash. Now it
sends the hash, and the visitor can say that the text was a key. The terminal check wants `key:` in front of one.

**76. The site locks its own doors.** A visitor can play with a throwaway key that lives in the browser, and any script on the page could read
it. So every exported page names the few scripts it may run, by their hashes, and the addresses it may call. The build writes that
policy into the page itself and not into a header, so it holds wherever the files are served, and every browser test runs under it.

**77. The example is replaced, not patched in place.** The lending apps have no way to change their code, because a lender's terms should
not change under a seller. So when we found that the example could pay out money that others had received, we fixed the source, deployed
four new copies and kept the old addresses in `deployments/testnet.json`.

**78. A register that is written after the sale is not the same thing.** Our texts said that a fund abroad has nowhere to ask. That was
wrong: in India every factor files what it buys in a central registry, and anyone may search it for a fee. We corrected it everywhere. What
is different here is the moment of the answer, because the check and the payment are one transaction.

**79. A deal paid by bank looks like one on every page.** The seller reads that the register saw no money. The letter asks the buyer for the
invoice's own currency and gives the holder's bank details, which never leave the browser. It checks a typed IRN against the record before it
prints it. A buyer who scans its code sees the invoice and its holder before we ask for anything, and is told to call the seller first, because
a forged letter with new bank details is a common fraud. Our desk sells no cover on such a deal. The pool's contract cannot tell, and
[its limits](cover.md#limits) say so.

**80. The host may not add a script to our pages.** Our host puts a visitor counter of its own into every page it serves. The content policy
refused it, as it should, but each visitor then had an error in the console. The build now marks every page `no-transform`, so the host sends
it as we wrote it. In return the host no longer compresses the page itself, only its scripts and styles. That costs a little
speed, and the scores in [`evaluation.md`](evaluation.md) were measured after the change. The same check showed that our long policy had pushed the page's character set too far down for browsers to
find it at once, so it now comes first.

**81. The private route has a page of its own.** It was a tick box on the seller desk, so hardly anybody would have found the part that is hardest
to build. On `/hide` the visitor does not have to believe that the customer is hidden: the page fetches the transaction from Stellar's
server, searches every byte of it for six private values and four public ones, and takes any other word to look for. The public values are there to
show that the search works. The last step registers the same invoice openly and is refused, because hiding an invoice must not be a way to sell it
twice.

**82. "Not confirmed yet" is not "failed".** A transaction stays valid for two minutes, but the pages gave up after 40 seconds and the service after 60.
A call that went through late then looked like a failure: a gift of test money could be paid twice, and a page could try to register an invoice that it had
just registered. Now the browser waits until the call can no longer go through, the service keeps its note of a gift that may still
arrive, and a guided step that is refused because it was already done looks at the record before it calls that an error. In the same way, a network server
that does not answer about a contract no longer counts as "there is no such contract".

**83. The visitor's own refusal is on the ledger.** A wallet tries a call before it sends it, so a refused call normally never becomes a
transaction. The pages used to link to one that our script had forced through. Now they send the visitor's refused call too, from the
visitor's throwaway account and with that account's test XLM. A call that fails cannot be priced, so the page prices the purchase while the invoice is still free
and uses that later. The refusal shows at once, and its transaction a few seconds after. If the ledger does not show the
register's error 2, the page falls back to the recorded one. `/hide` does not do this: the refused call there is the open one, and it would show the customer
that the page has just hidden.

**84. The lender pays, and asking stays free.** Until now we only listed who might pay one day. Whoever takes an invoice is the one
protected by the register, at the moment it takes it, so that is where a small fee belongs. A price for asking would keep small sellers and lenders
from asking, and each question nobody asks is a chance to sell an invoice twice. The contract takes no fee today, and no lender has agreed to a price.

**85. A lender who pays by bank is not turned away.** Most invoice finance moves by bank, so a register that only knows USDC would wait for
its lenders to change how they pay. `lock` takes the invoice without moving money. Because the ledger cannot see the bank payment, only a lender that
the seller named in the offer may use it, and the record says that the register did not see the advance paid.

**86. Long runs use a register of their own.** A thousand test invoices on the public register would bury what visitors do there. `PLEDGE_DEPLOYMENT`
points a script at another register, and the result file names the address and the hash of the code it ran on.

**87. What leaves the browser is written down first.** A payment can arrive although its answer got lost, and a page that is closed in between
never hears of it. So the page notes a payment before it sends it, sends the same request when somebody presses the button again, and asks the
ledger what happened instead of assuming that nothing did.

**88. A page says what it does not know.** An unread balance shows as "…", not as zero, and the page keeps asking. A list that the service kept from
before says that it is old. A pile of invoices counts the ones without an answer apart from the checked ones, and its spreadsheet says when the register was
asked, because "free" is true for one moment only. After every step, whatever came of it, the figures beside it are read again, and once more a few
seconds later, because the server that is asked can be a ledger behind.
