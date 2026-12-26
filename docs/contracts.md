# Contracts on testnet

Every contract the project uses, and whether the code on the ledger is the code in this repository. `pnpm verify` repeats the
comparison against Stellar's public servers.

<!-- numbers:contracts -->
| Contract | Address | Code on the ledger |
| --- | --- | --- |
| Invoice registry | [`CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ`](https://stellar.expert/explorer/testnet/contract/CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ) | same as `pledge_registry.wasm` built here |
| USDC (Circle) | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) | another party's contract |
| EURC (Circle) | [`CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ`](https://stellar.expert/explorer/testnet/contract/CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ) | another party's contract |
| Exchange rates (Reflector) | [`CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W`](https://stellar.expert/explorer/testnet/contract/CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W) | another party's contract |
| Rupee rate (MOCK) | [`CDIPJBDJZSN3YQUSQWKEL4ABEDG6NMLSGM2EG7EQE3SZL54SRV6WHX6B`](https://stellar.expert/explorer/testnet/contract/CDIPJBDJZSN3YQUSQWKEL4ABEDG6NMLSGM2EG7EQE3SZL54SRV6WHX6B) | same as `mock_oracle.wasm` built here |
| Receivable notes, factory | [`CDHHNE5V4Q4XYAI7EIFRL5OYFQ7UMFTC6DOXKZBZAUAU44MBAH3COBN2`](https://stellar.expert/explorer/testnet/contract/CDHHNE5V4Q4XYAI7EIFRL5OYFQ7UMFTC6DOXKZBZAUAU44MBAH3COBN2) | same as `pledge_notes.wasm` built here |
| Invoice vault | [`CCIEYCZYQXCNVVL25KQETCU2IQXNVQVC25W7GHCHEYPKQU6PGQVIZEDM`](https://stellar.expert/explorer/testnet/contract/CCIEYCZYQXCNVVL25KQETCU2IQXNVQVC25W7GHCHEYPKQU6PGQVIZEDM) | same as `pledge_vault.wasm` built here |
| Local-currency payment | [`CAK5YZK5UTJG3RHL2BLXZTHXUTJCEVKIMAIUTQP2M2QNSW3DA3BFFMFT`](https://stellar.expert/explorer/testnet/contract/CAK5YZK5UTJG3RHL2BLXZTHXUTJCEVKIMAIUTQP2M2QNSW3DA3BFFMFT) | same as `pledge_local_pay.wasm` built here |
| Agent account (spending limit) | [`CBKMO52YOPUD5QPBRTZADU2BIN3CTNMGXER2U5X3N36DRRIIUVUS33W4`](https://stellar.expert/explorer/testnet/contract/CBKMO52YOPUD5QPBRTZADU2BIN3CTNMGXER2U5X3N36DRRIIUVUS33W4) | same as `agent_account.wasm` built here |
| Post-quantum account (ML-DSA-44) | [`CANXUNY6GRAVCU5G4IA6I6AUU2XF3ZCIXA4BO2DQPXIGNFLVVIBTQPWV`](https://stellar.expert/explorer/testnet/contract/CANXUNY6GRAVCU5G4IA6I6AUU2XF3ZCIXA4BO2DQPXIGNFLVVIBTQPWV) | same as `pq_account.wasm` built here |
| Payment passport | [`CCZZACC6ACMAKU5YJDFQKEMNC3T4YHMAXVOJVOYWGT5GXEQYBMOQSEPM`](https://stellar.expert/explorer/testnet/contract/CCZZACC6ACMAKU5YJDFQKEMNC3T4YHMAXVOJVOYWGT5GXEQYBMOQSEPM) | same as `pledge_passport.wasm` built here |
| Cover pool | [`CB35DAY5HXGNEVDEMCOLKNOMMV6FF4MKTE5GUOOBMFN3EXQQEKLOJTZX`](https://stellar.expert/explorer/testnet/contract/CB35DAY5HXGNEVDEMCOLKNOMMV6FF4MKTE5GUOOBMFN3EXQQEKLOJTZX) | same as `pledge_cover.wasm` built here |
| Price guard | [`CDRACADGYO57U7CMQCIAXMXUUFGWFJGFRYTDTFOETNECL2FTXNO2DWJV`](https://stellar.expert/explorer/testnet/contract/CDRACADGYO57U7CMQCIAXMXUUFGWFJGFRYTDTFOETNECL2FTXNO2DWJV) | same as `price_guard.wasm` built here |
| Lending app A, its own list only (EXAMPLE) | [`CC2QGYJHWFG65LC5PNHFOBQCFELNR3SOALNJXH2HUYMJ3JIRQH73U2YS`](https://stellar.expert/explorer/testnet/contract/CC2QGYJHWFG65LC5PNHFOBQCFELNR3SOALNJXH2HUYMJ3JIRQH73U2YS) | same as `example_lender.wasm` built here |
| Lending app B, its own list only (EXAMPLE) | [`CDCDYMFGLGGO3K7FEMROLWXAO3EP76VSF2CNMIZ4D5AX4GPZNMPYOTKG`](https://stellar.expert/explorer/testnet/contract/CDCDYMFGLGGO3K7FEMROLWXAO3EP76VSF2CNMIZ4D5AX4GPZNMPYOTKG) | same as `example_lender.wasm` built here |
| Lending app A, with the register (EXAMPLE) | [`CDXL5CRZKVZEOEPUOT6KDOMN53BCB6XBPKWDO7HUXQ4JOASK2JY73JAM`](https://stellar.expert/explorer/testnet/contract/CDXL5CRZKVZEOEPUOT6KDOMN53BCB6XBPKWDO7HUXQ4JOASK2JY73JAM) | same as `example_lender.wasm` built here |
| Lending app B, with the register (EXAMPLE) | [`CDXM52W7QPKV25KWSQRO5JRMHA6BCQXJBMAYYT2GS42VHF4JPTNZYIFR`](https://stellar.expert/explorer/testnet/contract/CDXM52W7QPKV25KWSQRO5JRMHA6BCQXJBMAYYT2GS42VHF4JPTNZYIFR) | same as `example_lender.wasm` built here |

14 of 14 contracts this project deployed run exactly the Wasm that `stellar contract build` makes from commit `c506733`: the hashes of the code fetched from the ledger and of the local build are the same (`node scripts/verify-wasm.ts`, 2026-12-26 10:13 UTC). CI rebuilds all of them and fails if a hash differs.

GitHub signs what CI built. 13 of 14 contracts on testnet run a file with such a signature (`node scripts/signed-build.ts`, 2026-12-24 19:10 UTC). To check one yourself:

```bash
stellar contract fetch --network testnet --id CB35DAY5HXGNEVDEMCOLKNOMMV6FF4MKTE5GUOOBMFN3EXQQEKLOJTZX --out-file code.wasm
gh attestation verify code.wasm --repo Prashant-thakur77/pledge
```

Registry Wasm SHA-256: `197681abda3d802db51cd55aa61a39597c2cdb778615ce273b2fc1d45f61041e`

Version 2 replaced `873a566c…` through the contract's own governance: two of three keys proposed it ([ff8e70b0](https://stellar.expert/explorer/testnet/tx/ff8e70b01da0816ff71aa54f6ef219927b9d7906d28a61d970ff071136306d23); on testnet this project holds all three), and it was carried out after two days in public ([962f9137](https://stellar.expert/explorer/testnet/tx/962f913784a2e0d64ffc9c5118a2e7bd664ab95189f9619cbb6d131a1d6496e7)).

Version 3 replaced `2fdfb952…` through the contract's own governance: two of three keys proposed it ([ad62d527](https://stellar.expert/explorer/testnet/tx/ad62d52750adc7f5745fb92889401bbb91fbbe27afa7de5f4e43304fbedf3ef8); on testnet this project holds all three), and it was carried out after two days in public ([95040e6b](https://stellar.expert/explorer/testnet/tx/95040e6bb27ada5575121febeb9876f6e1a5e260ca0160f9b22b8de5a8b043dc)).

On the Stellar Registry the contract is [`unverified/pledge`](https://testnet.rgstry.xyz/contracts/unverified/pledge) ([52adafa5](https://stellar.expert/explorer/testnet/tx/52adafa509d10f66c0ac34533ddd9e560d186216facfc517f79936cc9b0084f5)) and its code is [`unverified/pledge-registry`](https://testnet.rgstry.xyz/wasms/unverified/pledge-registry) 1.0.0 ([5e02f91e](https://stellar.expert/explorer/testnet/tx/5e02f91e07d38f236c76bb51b3b3c5494066437a7467fbaf9b03f17580613110)).
<!-- /numbers -->
