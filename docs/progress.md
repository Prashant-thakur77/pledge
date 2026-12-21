# Progress

Gate results, newest last. Each gate records the numbers as they were when it passed; later work added tests and
contracts, and the current counts are in the [README](../README.md#tests-and-security).

## Gate 0: setup and discovery

```
$ cargo build --workspace
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.07s
$ pnpm -r build
$ tsc -p .
```

Findings: [discovery.md](discovery.md)

## Gate 1: government signature within the CPU budget

```
test result: ok. 8 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
test result: ok. 8 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.58s
baseline           402,576 instructions  0.1% of 400,000,000
verify          33,029,444 instructions  8.26% of 400,000,000
verify_limb32   25,866,245 instructions  6.47% of 400,000,000
verify_parse    33,884,477 instructions  8.47% of 400,000,000
```

Passed: native verification in the contract (path A). Full registration is measured in gate 2.

## Gate 2: registry contract

```
contract tests        all passing (cargo test --workspace)
line coverage         96.63% of contracts/crypto and contracts/registry
property test         10,000 random sequences, 0 violations
fuzz, 10 min each     parsers 3,631,369 runs, evidence 18,007, operations 23,042; 0 crashes
registry Wasm         93,485 bytes of 131,072

testnet, limit 400,000,000 instructions
register_india    34,581,086 instructions   8.65%  0.0369996 XLM
register_brazil    1,029,634 instructions   0.26%  0.0356686 XLM
ack                  942,147 instructions   0.24%  0.0356382 XLM
ask                  947,907 instructions   0.24%  0.0136511 XLM
pledge             2,185,672 instructions   0.55%  0.0048682 XLM
pay_part           1,094,450 instructions   0.27%  0.0010798 XLM
pay_rest           1,146,399 instructions   0.29%  0.0012651 XLM
bump                 815,759 instructions    0.2%  0.6218828 XLM
```

Registering a government-signed invoice uses 8.65% of the limit, against a gate of 60%.

## Gate 3: adapters

```
shared fixtures       identical keys from Rust and TypeScript (fixtures/keys.json)
real access keys      124,759 checked, 12,476 of them damaged on purpose, 0 mismatches
```

## Gate 4: SDK, indexer, sponsored fees

```
random operations     506 accepted, 7,257 refused by the contract, 10 lost a race
index against chain   305 invoices, 3 sellers' exposure, 0 differences

two passkey accounts with no XLM, testnet, fees paid by OpenZeppelin Channels (testnet)
 10.4 s  Create the seller's passkey account  3ebce1b6
 10.0 s  Link the made-up tax identifier (MOCK binder)  687e368f
  9.3 s  Register the signed invoice  4863ba96
  9.5 s  Offer it for financing  7f7abbc5
  8.8 s  Create the financier's passkey account  5b2818ee
  8.5 s  Give the financier test USDC (MOCK treasury)  54f8b5f3
  9.3 s  Take the invoice and pay the advance in one transaction  9e357b16
```

The passkey devices in this check are software. A check with a real phone is listed as a manual step.

## Gate 5: the apps

```
pnpm demo             starts the network, contracts, test invoices, API and site on one machine
browser journey       seller, financier, second financier, buyer and explorer: 5 of 5 tests pass, no console errors
                      an inflated advance and a second financier are both refused
pages                 7 pages at 1280 and 375 px: no accessibility violations, no console errors, nothing overflows
Lighthouse, local     lowest accessibility 100, lowest performance 97
withdrawal, testnet   2 USDC from a passkey account to the test anchor, completed  2b8485ee
```

The browser journey found a fault that the earlier checks missed: a passkey account could register an invoice but
not finance one, because that approval covers two calls. It is fixed, and gate 4 now finances an invoice too.

## Gate 6: paid checks and the underwriter

```
unpaid request        402 with the price, no answer
payments              25 of 0.001 USDC, 25 confirmed on the ledger
time to a paid answer p50 8.5 s, p95 9.3 s
network fee           0.0011783 XLM, paid by the facilitator; the agent spent 0 XLM
over its budget       the agent does not pay

accept   Genuine invoice, fair advance         paid in 011ed012
decline  Same invoice, inflated advance        paid in 1e7c0161
decline  Amount changed after signing          no payment needed
decline  Invoice that another financier holds  paid in c0e0b867
decline  Invoice that nobody registered        paid in 1743212f
accept   Invoice on offer to everyone          paid in 3c2dedee
```

A payment is settled only after the answer is ready, so a failed check costs nothing.

## Gate 7: another contract uses the register

```
example pool tests    4 of 4 pass
testnet
AmountExceedsSigned The pool is asked for twice the advance  36db88ca
FINANCED            The pool takes the invoice and pays 7.97 USDC  2395f929
PAID                The buyer pays 9.96 USDC, which goes to the pool  e1f9e565
PLEDGED             A factor takes a second invoice directly  671ce34a
AlreadyPledged      The pool is asked to finance that invoice too  036ea1b3
```

The pool is an EXAMPLE contract written for this project. It shares no code with the register. An integration with a
contract from another team has not been run yet.

## Gate 8: measurements

```
fraud, February 2024, 78,724 requests          caught   honest requests stopped
  PLEDGE, signed invoices                       77.8%    0%
  PLEDGE, document number only                  43.4%    0%
  fingerprints that also match similar ones     62.2%    15.1%
  company lien search                           97.3%    79.8%
same decisions on testnet                       2,000 of 2,000 requests
full cycles on testnet                          1,000, with 5,594 transactions, 11,154 record checks, 0 violations
QR code to financed invoice, fees sponsored     200 of 200 runs, p50 30.1 s, p95 31.1 s
tests                                           70 contract, 68 package and service, 21 browser; 96.69% of contract lines
random sequences and fuzzing                    10,000 sequences, 4,025,481 runs, 0 crashes
documents                                       pnpm readme:numbers --check finds no difference
```

Three results are worse than hoped. PLEDGE catches nothing when one sale gets a second genuine invoice or when buyer and
seller lie together. Without a government signature it catches less than a fingerprint register. A seller waits half a
minute, because registering, offering and financing each need their own ledger.

The first long run on testnet reported one violation. [evaluation.md](evaluation.md) explains it.

## Gate 9: testnet and the live site

```
registry              CBRZP7DYFEQTPONPPUKNNP4YN5B7CYAAHLPDRDJEDTFPYJCW3AG5ZPPQ
Stellar Registry      unverified/pledge and unverified/pledge-registry 1.0.0
replay                3855da77 79e637f0 750ef0cc f9ef3758 c2f0aa93 701c5844
live site             https://pledge.prashantthakur.dev
browser tests, live   21 of 21 pass
Lighthouse, live      7 pages, lowest accessibility 100, lowest performance 97
links                 65 checked, 0 broken, 1 opens only for people
```

The first live run failed. The load tests had used up the database's writes for the day and the test money of the demo.
Load tests now use their own account. The service answers from the ledger when the database is full, and all 21 tests
passed in that state.
