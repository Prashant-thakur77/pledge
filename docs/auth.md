# Who may sign

Every change in the register needs the signature of the account it concerns. What that account is decides how the
signature is made.

| Account | How it signs | Where it is used |
|---|---|---|
| Passkey smart account | Fingerprint, face or device PIN. There is no seed phrase | The default on the site |
| Ordinary Stellar account | A browser wallet or a key | Financiers, scripts, the underwriting program |
| Contract | The call itself, because the contract is the caller | The example pool |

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
| company | Open an account with a passkey | done | [08753d24](https://stellar.expert/explorer/testnet/tx/08753d248ba4e6ef6c76883fbb569e35f5637bb4a8ddcbb540be712fd5f2580e) |
| company | Let the clerk call the registry, and only that | done | [b9b1a2c1](https://stellar.expert/explorer/testnet/tx/b9b1a2c12c1e0c18273007459fa3a7402c966cd4dd28ba841a697d1ab686af41) |
| clerk | Confirm a debt of 1.50 USD for the company | done | [07c8e1a9](https://stellar.expert/explorer/testnet/tx/07c8e1a968ba1d362ac44ebd73adb57e0e95f0c9f969b73a03057132f107427e) |
| clerk | Pay the invoice with the company's money | refused by the company's account | None. The call was stopped before it was sent |
| company | Pay the invoice | done | [16806fbf](https://stellar.expert/explorer/testnet/tx/16806fbf0f67a372ced65ab427ff8b73c34dde0f1a89c76f3ef50b5c4fdd5527) |

The account's error code for the refusal was 3002: no rule covers this call.
<!-- /numbers -->

The rule names a contract, not single functions, so the clerk could also dispute a debt. An account that finances or sells
invoices should not use this rule as it stands: its clerk could hand over an invoice that the company owns, or offer one
too cheaply. Such a company needs a separate account for its purchases, or a policy contract on the rule.

Repeat it: `node eval/clerk_check.ts testnet`. The site itself has no page for adding a clerk.
