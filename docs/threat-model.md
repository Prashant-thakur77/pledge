# Threat model

PLEDGE answers one question for a lender: can I finance this invoice without someone else already having done so? This page
lists who might attack that answer, what stops them, and what does not. It describes version 3 of the contract, which adds
[private registration](privacy.md) to version 2. The [README](../README.md#contracts-on-testnet) says which version testnet
runs. The [cover pool and the passport](cover.md) and the [notes and the vault](notes-and-vault.md) have their own pages.

## Who can do what

| Role | Power | Limit |
|---|---|---|
| Seller | Registers, offers and cancels their own invoices | Must be linked to the tax number on the document. Cannot change anything once the invoice is financed |
| Financier | Takes an offered invoice, sells or releases the position | Cannot exceed the cap, and needs the seller's offer |
| Buyer | Confirms, pays or disputes a debt | Can dispute an invoice once. If the arbiter does not decide within 30 days, anyone can end the dispute |
| Binder | Links a tax number to an account | **MOCK on testnet.** Cannot move money or change an invoice |
| Arbiter | Decides disputes | Can cancel a disputed invoice or put it back. Cannot change its owner or amount |
| Steward (2 of 3 keys) | Proposes keys, settings and new code | Every proposal waits at least two days in public before anyone can carry it out, and no setting can shorten that. Revoking a key is immediate |
| Fee relay | Pays network fees | Can refuse a call. Cannot change what a user signed |

On testnet, one party holds all of these keys: this project. The separation above is in the code, not yet between people. A
real register would give the steward keys to different institutions, and the binder and the arbiter to others again.

## Attacks

| Attack | What stops it | Test |
|---|---|---|
| Finance one invoice twice | One record and one owner for each key, checked in the transaction that pays | [`first_brands.rs`](../contracts/registry/tests/first_brands.rs), [`props.rs`](../contracts/registry/tests/props.rs) |
| Two lenders at once | The ledger orders transactions. The second one fails and its money does not move | [`indexer_check.ts`](../eval/indexer_check.ts) runs into such races |
| Change the amount, number or parties | The RSA signature covers them | `one_changed_byte_breaks_the_signature` |
| Sign with one's own key | Only keys in the contract count, and a TEST key marks the record for good | [`india.rs`](../contracts/registry/tests/india.rs) |
| Write one document in two ways to get two keys | One accepted encoding. Duplicate fields, odd base64 and escaped names are refused | `rejects_signed_but_ambiguous_documents` |
| Cancel the invoice after selling it | Indian invoices can be cancelled for 24 hours. Younger ones are refused | `the_cancellation_window_ends_after_a_day` |
| Register somebody else's invoice | The account must be linked to the seller's tax number | `nobody_can_register_anothers_invoice` |
| Take an invoice for one unit of money | The seller signs a lowest advance | `a_dust_advance_cannot_capture_an_invoice` |
| Mark a competitor's invoice as financed | `lock` needs an offer that names the calling contract | `lock_needs_the_sellers_named_consent` |
| Freeze a financed invoice with one dispute after another | One dispute for each invoice, which ends after 30 days | `an_undecided_dispute_ends_after_thirty_days` |
| Remove the waiting period first, then change the code at once | The contract refuses a wait below two days | `unusable_settings_and_keys_are_refused` |
| A token that fails or calls back | The transaction is undone, and re-entry is refused | `a_failing_token_leaves_no_trace` |
| Push the exchange rate for one round | The rate must be fresh and close to the average of the rounds before it | [`fx.rs`](../contracts/registry/tests/fx.rs) |
| Prove an invoice that the government did not sign | The register checks the proof against the key it stores and the values shown beside it | [`india_proof.rs`](../contracts/registry/tests/india_proof.rs), [`circuit.test.ts`](../packages/prover/test/circuit.test.ts) |
| Register one invoice in private and again with its QR code | Both give the same key | `india_proof.rs` |
| Let the storage rent run out | An archived record is restored before use, not forgotten | [Rent](invariants.md#rent) |
| Make the relay pay for something else | It pays only for calls to our contracts and their tokens, for notes that our factory made, and for new passkey accounts. Every call that moves somebody’s money or invoice needs that person’s signature. Three kinds of call need none: `finance` of the vault, `settle` of the vault and the lending apps, and `end` of the cover pool. Each succeeds only after something about the invoice changed, so nobody can repeat one at our cost. The signer may be any account, and a contract account's own check runs at our cost, up to the network's limit for one transaction | [`relay-routes.test.ts`](../services/api/test/relay-routes.test.ts), [`abuse.test.ts`](../services/api/test/abuse.test.ts) |
| Use up the service for everyone | Requests, gifts and demo offers are counted for each network address, also when they arrive at the same moment, and each has an end for the day. The public lists read only the invoices they show | `abuse.test.ts` |

## What remains

- **Trust in the financier that a seller names.** An offer to everyone can only be taken with `pledge`, which pays the seller in the
  same transaction. An offer to one address can also be taken with `lock`, and then the register does not see any money. A lending
  contract needs that, because it pays from its own funds, and so does a lender who pays by bank. But a dishonest one could take the
  invoice and pay nothing, and the seller could not offer it again. So a seller should name only a contract whose code pays, or a
  lender it has an agreement with. The seller desk says so. The ledger does show who took the invoice and when
  (`a_named_account_can_take_an_invoice_and_pay_outside_the_ledger`).
- **Trust in the steward.** New code can change every rule. The two-day wait gives users time to leave, nothing more. It does not help
  someone whose money is lent out at that moment, or who holds a financed invoice: they have to wait for the buyer.
- **Trust in the binder.** A careless one could link a tax number to the wrong person, who could then offer invoices that
  belong to someone else.
- **One sale, several kinds of proof.** The register keys an invoice by its document. The same sale can be registered as a
  signed QR code, as a document number and as a buyer's confirmation. A financier who accepts only level 3 is not affected by
  the weaker copies. Anyone who accepts less should ask the seller for the signed document first.
- **Unsigned amounts and buyers.** At levels 2 and 0 the seller states both. Level 2 ranks above level 1 because the number
  is checked, but a buyer's own signature says more about the debt itself. Read the level as a kind of proof, not a score.
- **A leaked government key.** Anyone holding it could invent invoices until the steward revokes it. Invoices registered
  before that stay valid.
- **A wrong rate for a long time.** For euros, the [price guard](extras.md#price-guard) asks several providers and gives no
  price when they disagree. The register reads it once a waiting proposal has run; the README says whether it has. For other
  currencies one oracle is both the source and, through its earlier rounds, the check, so a steady error would pass. The cap on
  advances limits the loss.
- **A cancelled invoice** whose seller waited more than a day, and **a sale that never
  happened**. The government signs what the seller reports, without the buyer's word, so the signature is genuine in both
  cases. The contract cannot see either. A financier should ask the buyer before paying.
- **A hidden or foreign buyer cannot dispute.** The register does not know who the buyer is, so it cannot take a dispute
  from them. Nor does such an invoice show the buyer's earlier late payments. The cover pool therefore charges its highest
  rate for these buyers and gives all of them together one limit. A financier should ask the seller who the buyer is.
- **A waiting time that is far too long.** The contract refuses a wait below two days but has no upper limit. Two steward
  keys could set one so long that no later change ever takes effect. Invoices would go on working under the last settings.
- **The private route reads less of the document.** A proof shows that the signed text contains the fields the register needs,
  each under its own name. The check of a full QR code also refuses anything unusual around them. If the government's key
  ever signed another kind of document with the same field names, the proof would accept it and the QR code would not.
- **Privacy.** Registering a signed QR code publishes both tax numbers, the invoice number and the amount. A proof hides the
  buyer and the invoice number, but not the amount or the time of signing.
- **Test keys in the browser.** The site can make a throwaway key and keeps it in the browser, where any script on the page could
  read it. So each page carries a content policy: only the site's own scripts run, and the page can call only the addresses it needs
  (`apps/web/scripts/policy.ts`). A library that we ship ourselves would still count as our own script. For real money use a passkey
  or a wallet, which never hand out the key.
- **Libraries.** What `pnpm audit --prod` still lists belongs to parts of the wallet kit that the site does not load. None of it is
  in the built files.
- **The explorer and the API are conveniences.** They read the chain but could be wrong or offline. A contract or a
  lender should call the register itself, as `lock` does.
- **No audit.** The tests, the fuzzing and the reviews are ours. That includes the circuit, and the proof verifier is a beta
  version.
<!-- numbers:size_line -->
- **Little room for new rules.** Version 3 of the register takes 126,114 of the 131,072 bytes that the network allows for one contract.
  A larger change must move something into a contract of its own, as the price guard and the cover pool are.
<!-- /numbers -->
