# Registering an invoice without showing it

The usual way to register an Indian invoice puts its whole QR code on a public ledger: both tax numbers, the invoice
number, the date and the amount. A company may not want its customers listed there. So version 3 of the register takes a
**zero-knowledge proof** instead: the government signed this invoice, here is its key and its amount, and the rest stays
with the seller.

This sale is on testnet. The invoice stays unpaid, so anybody who asks for it gets the same refusal:

<!-- numbers:hidden_sale -->
| Step | Result | Transaction |
| --- | --- | --- |
| The seller registers the invoice by its proof | `REGISTERED` | [ab6de55a](https://stellar.expert/explorer/testnet/tx/ab6de55a39e5b141f78cba76993739b5e81a895c1d45011cceda066b9d816637) |
| The seller brings the same invoice again, this time with its QR code | `AlreadyRegistered` | [6846a197](https://stellar.expert/explorer/testnet/tx/6846a197113878c39c9738d6b6f50c08cc8ea96ec5fdc240bed373fd6e7ea730) |
| Financier A takes it and pays 4.89 USDC, without knowing the buyer from the ledger | `PAID` | [1076e59a](https://stellar.expert/explorer/testnet/tx/1076e59a1b53a8561298ceb703730b7b058d7575daacd9cfc4b7b3671c02c872) |
| Financier B tries the same invoice | `AlreadyPledged` | [67df746f](https://stellar.expert/explorer/testnet/tx/67df746ff07190da3728b3d1c1faf9b95e4864580cba262d5cc1eeb33559ff4c) |
<!-- /numbers -->

## What the proof says

The seller's browser takes the QR code and proves, without sending it anywhere, that:

1. it carries a valid RSA-2048 signature under the government's published key;
2. the register's key is the SHA-256 of its invoice reference number, as for a QR code shown in full;
3. it is an invoice, for this amount, signed at this time;
4. the seller's tax number gives this hash, so only the account linked to that number can register it;
5. the buyer's tax number, hashed with a secret that only the seller has, gives this other hash.

The register checks the proof itself, in the same call that stores the record. No server and no third party vouches for it.

**The key does not change.** So an invoice registered in private cannot be registered again with its QR code, or the other
way round. Financing, paying and `lock` work as before.

## What becomes public

| | With the QR code | With a proof |
|---|---|---|
| Buyer's tax number | Public | **Hidden** |
| Invoice number and reference | Public | **Hidden** |
| Seller's tax number | Public | Hashed with the register's public salt. Someone who already suspects a number can test it |
| Amount | Public | Public. The register needs it to limit the advance |
| Time of signing | Public | Public. An invoice younger than a day is refused |
| Seller's account, and later the financier's | Public | Public |

Say that it hides **the buyer**. It does not hide that there is an invoice, or how large it is.

**Showing the buyer to a financier.** The seller gives the financier the secret and the buyer's tax number. Anyone who has
both can work out the hash and compare it with the record: `hiddenBuyerRef(secret, taxNumber)` in the SDK.

**On the site**, [/hide](https://pledge.prashantthakur.dev/hide) plays it in four steps. You get a signed test invoice, register it by
its proof, search the transaction that Stellar's server returns for the customer or for any word you like, and then try to register
the same invoice with its QR code.

The seller desk offers "Hide my buyer" for an Indian invoice as soon as the register it talks to is version 3.
The desk then gives the seller a link for the financier. The tax number and the secret are in the part after the `#`, which
browsers do not send to any server; the record page compares them with the ledger by itself. Send that link like any
other private document: whoever has it knows the buyer.

## Measured

<!-- numbers:private -->
|  | With a proof | With the QR code |
| --- | --- | --- |
| Instructions | 114,437,758, 28.6% of the limit | 34,833,988, 8.7% |
| Network fee | 0.0155 XLM | 0.0094 XLM |
| Transaction size | 19,856 bytes, 9,152 of them the proof | 2,648 bytes |
| Making it in a desktop browser | 10.6 s the first time, 6.2 s after that; about 474 MB of memory | At once |

The browser times are from 13th Gen Intel(R) Core(TM) i7-13650HX, on one thread. We have not measured a phone.
<!-- /numbers -->

These numbers come from a register of its own, with the same code, whose keys were thrown away after the run.
`node eval/private_check.ts testnet` repeats it.

<!-- numbers:private_steps -->
| Step | Result | Transaction |
| --- | --- | --- |
| Link the seller's hashed tax number to its account (MOCK binder) | `BOUND` | None |
| Raise the amount shown beside the proof | `REFUSED: BadProof` | [726f3424](https://stellar.expert/explorer/testnet/tx/726f34243d0fe24d8cb1853ea13ca0a1d876b7af1f46d13e3cf323e898711610) |
| Register the invoice by its proof | `REGISTERED` | [c10ac4bc](https://stellar.expert/explorer/testnet/tx/c10ac4bc17abfb3466ba880ca29f0766e21e9a680d1a1cb5fc317892d44c5f69) |
| Register the same invoice again with its QR code | `REFUSED: AlreadyRegistered` | [01d8f686](https://stellar.expert/explorer/testnet/tx/01d8f686d109c5d6109f68cf3688445552431c59118fc72d3fd9fe9700c19620) |
| Register another invoice with its QR code | `REGISTERED` | [8f236e54](https://stellar.expert/explorer/testnet/tx/8f236e54a3c568e4fd85e093dea2025ac8b5767e2a7850c5b48abcc28bda6783) |
| Register that one again by a proof | `REFUSED: AlreadyRegistered` | [d1277a6a](https://stellar.expert/explorer/testnet/tx/d1277a6a79165b81486f2312060f8f5664b0a0091b5ae4382a4f2f4f56ab1639) |
| Look for 7 private values in the transaction | `NONE FOUND` | None |
| Offer it for financing | `OFFERED` | [8ea3d0d8](https://stellar.expert/explorer/testnet/tx/8ea3d0d8c45276908d5b21d759481865ad46ca770ed5a48c3f5fefcf1559abfa) |
| Finance it | `PLEDGED` | [fb3a126b](https://stellar.expert/explorer/testnet/tx/fb3a126beea218daaa9b89090b49d0b300bf18684ff17ab6ff18e373366d33f9) |
| Finance it a second time | `REFUSED: AlreadyPledged` | [3bc69497](https://stellar.expert/explorer/testnet/tx/3bc694978ee5f472b2eecf2631d6f3f4f852c0c29b2da4ad25fb6ebdda46b6fc) |
| Pay it in full | `PAID` | [ed71428a](https://stellar.expert/explorer/testnet/tx/ed71428af523369ca5b92629517491945d672a5a53605daeb953028c140a4fe3) |
<!-- /numbers -->

## How it is built

- The circuit is in [`circuits/private-invoice`](../circuits/private-invoice/src/main.nr), written in Noir, with our own RSA and
  SHA-256 inside. [`circuit.test.ts`](../packages/prover/test/circuit.test.ts) plays a seller who tries to prove what the
  government did not sign; each attack starts from an honest proof and changes one thing.
- [`packages/prover`](../packages/prover/src/index.ts) turns a QR code into the evidence the register takes. It runs in a
  browser or in Node.
- The register checks an UltraHonk proof with the network's BN254 host functions. The verification key is part of its
  code, so another circuit means an upgrade, with its two days of waiting.

```ts
import { newBlind, proveIndiaQr } from '@pledge/prover';

const secret = newBlind();                         // keep it: nobody can work it out again
const evidence = await proveIndiaQr(qr, { modulus, idSalt, blind: secret });
await register.register({ seller, evidence, due });
```

## Limits

- **A hidden buyer cannot dispute.** The register does not know who it is. If the invoice is wrong, the buyer has to turn to
  the seller or the financier. Financiers should ask for the secret, or treat the buyer as unknown.
- **A hidden buyer has no payment record.** The [passport](cover.md) counts such an invoice for the seller only. The cover
  pool charges its highest rate for it and has one limit for all such buyers together.
- **A lost secret cannot be recovered.** The record stays valid, but nobody can show who the buyer is.
- **Very long invoices do not fit.** The signed text may have 695 characters. An invoice above that, or one whose amount is
  written in quotation marks, has to be registered with its QR code.
- **It reads fields, not the whole document.** The proof shows that the signed text contains an invoice type, both tax numbers,
  the amount, the reference and the date, each under its own name. The register's check of a full QR code is stricter: it
  also refuses unknown forms of the document around those fields. India's portal signs one form, so both accept the same
  invoices today.
- **The first proof downloads about 12 MB**: the prover from this site, and a public setup file from a content network, which
  sees the visitor's address but nothing about the invoice.
- **Not audited.** Neither our circuit nor the version of the proof system's verifier in the register has had an outside audit.
  A register for real money needs one first.
- **Only India.** A Brazilian access key contains the seller's tax number, and the register's key is made from it. Hiding it would
  need another kind of key, so old and new records would no longer exclude each other.
