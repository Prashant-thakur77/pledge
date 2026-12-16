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
