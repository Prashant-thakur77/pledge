# Who may sign

Every change in the register needs the signature of the account it concerns. What that account is decides how the
signature is made.

| Account | How it signs | Where it is used |
|---|---|---|
| Passkey smart account | Fingerprint, face or device PIN. There is no seed phrase | The default on the site |
| Ordinary Stellar account | A browser wallet or a key | Financiers, scripts, the underwriting program |
| Contract | The call itself, because the contract is the caller | The example lending apps, the vault |

## One approval can cover several calls

When a financier takes an invoice, one approval covers two calls: `pledge`, and the transfer of the advance inside it. A
smart account checks each of them against its rules. Neither part can happen without the other.

The fee relay submits the transaction but is not part of the approval. It cannot change the calls, the amounts or the
receiver.

## A clerk for the buyer

A buyer's accounts clerk should be able to confirm a debt without being able to spend the company's money. The company's
smart account does this with one extra rule:

1. The company account opens with a passkey. Its first rule lets that passkey sign anything.
2. The company adds a rule: the clerk's own Stellar account may sign for calls to the register, and only there.
3. The clerk confirms a debt. The account contract asks for the clerk's signature in place of the company's passkey.
4. The clerk tries to pay. The payment contains a call to the USDC contract. No rule of the clerk covers that call, so
   the account refuses the whole payment.

The run below is on testnet. The passkey device is simulated in software.

<!-- numbers:clerk -->
| Who | Step | Result | Transaction |
| --- | --- | --- | --- |
| company | Open an account with a passkey | done | [0862b744](https://stellar.expert/explorer/testnet/tx/0862b744001b8212e8955f393bfa4ee9d7a4b8653e251b1119e2fc397cac95e7) |
| company | Let the clerk call the registry, and only that | done | [4e7fb9a3](https://stellar.expert/explorer/testnet/tx/4e7fb9a34a3e30cc9977c03b184eec69c327a059381a45c37e75f11aa6c4ef93) |
| clerk | Confirm a debt of 1.50 USD for the company | done | [d46aeac7](https://stellar.expert/explorer/testnet/tx/d46aeac72804983301cc245f127fe8f482d3def51aac86a82b80cc5fd7ad0589) |
| clerk | Pay the invoice with the company's money | refused by the company's account | None. The call was stopped before it was sent |
| company | Pay the invoice | done | [01997f6a](https://stellar.expert/explorer/testnet/tx/01997f6ab2adcc72f0e1746fedd0e44eae933820d471c955193b26250a180b79) |

The account's error code for the refusal was 3002: no rule covers this call.
<!-- /numbers -->

The rule names a contract, not single functions, so the clerk could also dispute a debt. An account that finances or sells
invoices should not use this rule as it stands: its clerk could hand over an invoice that the company owns, or offer one
too cheaply. Such a company needs a separate account for its purchases, or a policy contract on the rule.

Repeat it: `node eval/clerk_check.ts testnet`. The site itself has no page for adding a clerk.
