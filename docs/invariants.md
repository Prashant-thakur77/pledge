# Invariants

Each invariant names the tests that check it. `props.rs` applies random sequences of every operation, with
random callers and amounts, and checks I1, I2, I5, I7, I8 and I9 after each step. `upgrade.rs` upgrades both earlier versions through
governance while invoices are open, and checks that nothing about them changes.

| | Invariant | Tests |
|---|---|---|
| I1 | An invoice has at most one owner. The owner changes only through `transfer_pledge`, signed by the current owner. | `props.rs`, `lifecycle.rs` |
| I2 | `paid` never exceeds `owed`. `pay` takes at most the remainder and never touches the rest. | `props.rs`, `lifecycle.rs` |
| I3 | If any check or the token transfer fails, nothing changes. | `adversarial.rs` |
| I4 | A `GovSigned` record was signed by a key that was active at registration and in use on the invoice's date. | `india.rs` |
| I5 | At the time of the pledge, the advance is within the haircut of the converted face value, and the seller agreed to it. | `props.rs`, `fx.rs` |
| I6 | Adding a key, revoking one and changing the settings cannot move funds or change an invoice, and the registry never holds a balance. An upgrade replaces the code, so it could change anything. It takes two of three steward keys and waits two days in public. | `governance.rs`, `props.rs` |
| I7 | `Paid`, `Released` and `Cancelled` are final, and a used key can never be registered again. | `props.rs`, `lifecycle.rs` |
| I8 | `exposure(seller, currency)` equals the sum of the seller's financed, unsettled invoices below level 3. Version 1 left out level 2, and invoices financed under it stay uncounted. | `props.rs` |
| I9 | Tokens are neither created nor lost: what payers and financiers give is what owners and sellers get. | `props.rs` |
| I10 | A buyer whose account is linked to the reference on the record can dispute an invoice once, and a dispute that nobody decides ends after 30 days. | `lifecycle.rs` |
| I11 | A proposal runs within 14 days after its wait or never, and never after a later decision on the same key, on the settings or on the code. | `governance.rs` |
| I12 | A buyer that nobody can look up is recorded as such: its reference starts with eight zero bytes. A foreign buyer gets a different one for every invoice. For a private registration the seller picks the secret behind it, and two invoices with the same secret get the same reference. | `india.rs`, `india_proof.rs` |

## What the registry does not guarantee

- It cannot tell that an Indian invoice was cancelled at the portal. The signature stays valid. It only refuses
  invoices that are young enough to be cancelled later.
- A buyer and seller who collude can create a `BuyerAcked` invoice for a sale that never happened.
- The same sale can be registered once per kind of evidence, for example as a signed QR code and again as a
  buyer acknowledgement. A financier who requires `GovSigned` is safe from the weaker copy.
- For `IssuerSigned`, the amount and the buyer are the seller's statement.
- It only protects financiers who use it.

## Rent

Writes leave an entry with the network's minimum lifetime, and `bump` lets anyone pay for 120 days. Safety does not
depend on it. The network archives an entry whose rent has run out, but does not forget it: the next transaction that
touches the key restores it first, so an unpaid rent never frees an invoice for a second pledge.
