# Improvement log

What was found after the first complete version, what changed, and what the numbers said afterwards. A change stays only if
no measured result gets worse.

| Date | Found | Change | Result |
|---|---|---|---|
| 2026-12-17 | The hosted database stopped taking writes after a load test, and the test money ran out | The service answers from the ledger when it cannot write. Load tests use their own money | Browser tests pass, 21 of 21, while the database refuses writes |
| 2026-12-17 | Only we could repeat the replay on testnet, because it needed our keys | The public demo service links the seller and signs the test invoice for everyone else | Works from a fresh clone without keys |
| 2026-12-17 | The explorer did not say that our load tests made most of the invoices | It now gives both numbers, and the financier's list leaves the load tests out | The financier page is 2,986 px tall on a phone, down from 24,814 |
| 2026-12-17 | The README claimed more than the contract does when one sale has several kinds of proof | The README, the threat model and the integration guide say so and name the level to ask for | No measured number changed |
| 2026-12-17 | One proposal could remove the waiting period, a dispute could last for ever, the public total left out level 2, and company numbers with letters were refused | Version 2 of the contract, proposed on testnet through its own governance | Same decision on all fraud test requests. 10,000 random sequences broke no invariant |
| 2026-12-17 | `pnpm demo` failed on about one new machine in 13 (7.8% of random address pairs), because two addresses were sorted as text and not as bytes | `scripts/deploy.ts` sorts by bytes | A set of keys that made the old script fail now deploys |
| 2026-12-17 | Lenders were not told about a second genuine invoice for one sale, the fraud that the signature cannot catch | The financier page and the explorer point out invoices with the same seller, buyer, amount and day, or the same amount under another kind of proof | In the fraud test, the first of these warnings raises the share caught from 77.8% to 88.9%, and appears on 9.4% of honest requests |
| 2026-12-17 | A visitor had to open each transaction to check it | One button on the evidence page asks Stellar's public servers about all of them | 33 of 33 as recorded, in about 3 seconds |
| 2026-12-17 | The README said Lighthouse performance was 99 or better, but the live home page measured 91 to 97, because its heading moved when the font arrived | The two fonts load before the first paint | Layout shift 0 on every page. Performance 94 to 100 at the time; later runs measured 98 or better, which the README now says |
| 2026-12-17 | The free database ran out of reads for the day. The explorer asked for totals every 15 seconds, and each answer read the whole invoice table about five times | Totals and lists are kept until new events arrive, and the lists the desks poll have indexes | 426 rows read in the next 24 hours, against a limit of 5,000,000 |
| 2026-12-20 | Version 2 was waiting | Carried out after two days in public, through the contract's own governance | Same address and invoices. The costs were measured again on version 2 |
| 2026-12-20 | A reviewer could not tell which measurements ran on version 1 | The table of measurements names the network and the contract version for each row | No number changed |
| 2026-12-24 | Our own review found ways to drain the first cover pool and to stop the first vault | Both contracts, the passport and the notes were rebuilt and replaced on testnet ([cover](cover.md), [vault](notes-and-vault.md)) | The attacks are now tests that fail to pay |
| 2026-12-24 | When the contract could not be reached, the explorer said that an invoice was not in the register, and a buyer's empty record looked clean | The service, the site and the agent say that they do not know, and act on nothing | Browser tests break the storage, the service and the network in turn. Every page stands |
| 2026-12-24 | A browser that blocks storage broke every page, and one odd address stopped `pnpm start` | What the site remembers falls back to memory, a page that breaks says so, and the server answers any address | Same tests |
