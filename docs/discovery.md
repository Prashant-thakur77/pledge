# Discovery

Facts the build depends on, checked on 17 December 2026 against live services. Numbers that
appear in the README come from `eval/results`, not from this page.

## Network

| Fact | Value | How it was checked |
|---|---|---|
| Protocol on testnet | 30 | RPC `getNetwork` |
| Instructions per transaction | 400,000,000 | `stellar network settings --network testnet` |
| Memory per transaction | 40 MiB | same |
| Transaction size | 132,096 bytes | same |
| Contract Wasm size | 131,072 bytes | same |
| Events per transaction | 16,384 bytes | same |
| Footprint entries | 400 | same |
| Next testnet reset | none scheduled in 2026 | [Networks](https://developers.stellar.org/docs/networks) |

Tool versions: stellar-cli 30.1.0, soroban-sdk 30.0.0, @stellar/stellar-sdk 17.5.0.

## Tokens

Issuers come from [Circle's contract address pages](https://developers.circle.com/stablecoins/usdc-contract-addresses).

| Asset | Issuer | Contract |
|---|---|---|
| USDC | `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| EURC | `GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO` | `CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ` |

Testnet USDC can be bought with friendbot XLM on the testnet order book, so scripts can fund
themselves. EURC has no sellers there.

## Exchange rates

Reflector's FX contract on testnet is `CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W`
(SEP-40, 14 decimals, one round every 300 seconds, base USD). `assets()` lists EUR, GBP, CHF, CAD,
MXN, ARS, **BRL**, THB and XAU. **INR is not listed**, and `lastprice(INR)` returns nothing.

No second contract on testnet publishes INR or BRL without a paid key, so the second source for a
rate is Reflector's own earlier rounds. INR uses a fixed-rate contract labelled MOCK.

## India: the signed QR code

Source: [NIC QR code procedure](https://einvoice1.gst.gov.in/Documents/Qrcode_procedure.pdf) and the
[public key page](https://einvoice1.gst.gov.in/Others/Publickeys).

- A compact JWS, RS256, 2048-bit key, exponent 65537.
- Header: `alg`, `kid`, `typ`, `x5t`. `kid` is the upper-case hex SHA-1 of the certificate.
- Payload: `{"iss":"NIC","data":"<JSON document encoded as a string>"}`.
- `data` holds `SellerGstin`, `BuyerGstin`, `DocNo`, `DocTyp`, `DocDt` (`dd/MM/yyyy`), `TotInvVal`
  (a number with zero to two decimals), `ItemCnt`, `MainHsnCode`, `Irn` (64 lower-case hex digits) and
  `IrnDt` (`yyyy-MM-dd HH:mm:ss`, Indian time, no zone).
- Keys rotate. The one that signed the published sample was in use from September 2024 to June 2026, so
  validity is checked against the invoice's own date.
- An IRN can be cancelled for 24 hours. The QR carries no status, so **its signature still verifies after a
  cancellation**. The contract refuses invoices younger than 24 hours, after which no cancellation is
  possible, but it cannot see one that already happened.
- The published sample in `fixtures/in` verifies against the published IRP-1 production key. It names test
  GSTINs and an invoice value of 2 rupees.
- Sandbox tokens may also say `"iss":"NIC"`, so the issuer name is not a trust boundary. The key is.

## Wallets, fees, payments and fiat

| Topic | Finding |
|---|---|
| Passkey accounts | `smart-account-kit` 0.11.1, WebAuthn verifier `CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F` on testnet |
| Delegated signers | CAP-71: `env.custom_account().delegate_auth` inside `__check_auth` |
| Fee sponsorship | Hosted Channels service at `https://channels.openzeppelin.com/testnet`, called from a server |
| x402 | `@x402/stellar`, `@x402/express`, `@x402/fetch` 2.34.0; `https://x402.org/facilitator` supports `stellar:testnet` without a key |
| Test anchor | `testanchor.stellar.org`: SEP-10 and SEP-24; USDC, SRT and XLM withdrawals from 1 to 10 units |
| Contract registry | `stellar registry publish`; names under `unverified/` need no approval |

## Corrections to the original plan

1. **Contract time is in whole seconds.** The SDK exposes no millisecond clock, so records store Unix seconds.
2. **Reflector has no INR on testnet.** INR uses the labelled MOCK rate. BRL and EUR use live rates.
3. **The project skeleton generator cannot build SDK 30 contracts yet.** Contracts are built with
   `stellar contract build`, and clients are generated with `stellar contract bindings typescript`.
4. **There is no usable shared RISC Zero verifier on testnet.** It is not needed: see the RS256 decision.
5. **The pledge needs the seller's consent.** See design decision 5.
