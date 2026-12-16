# Progress

Gate results, newest last.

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

passkey account with no XLM, testnet, fees paid by OpenZeppelin Channels (testnet)
 15.1 s  Create the passkey account  c0dab979
  9.8 s  Link the made-up tax identifier (MOCK binder)  956f1201
 14.1 s  Register the signed invoice  23049f5e
  8.9 s  Offer it for financing  6f76652c
```

The passkey device in this check is software. A check with a real phone is listed as a manual step.
