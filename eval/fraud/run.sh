#!/usr/bin/env bash
# M1 and M2: every invoice of both months, plus injected fraud, through the
# baselines and the compiled contract. `--smoke` runs 1,000 invoices.
# Needs Python 3, Rust and stellar-cli.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -f target/wasm32v1-none/release/pledge_registry.wasm ] || stellar contract build
if [ "${1:-}" = "--smoke" ]; then
  python3 eval/fraud/inject.py 202401 --only 1000
  streams=(202401_smoke)
else
  python3 eval/fraud/inject.py 202401
  python3 eval/fraud/inject.py 202402
  streams=(202401 202402)
fi
for stream in "${streams[@]}"; do
  STREAM="$stream" cargo test -q -p pledge-registry --release --test fraud_stream -- --ignored
done
python3 eval/fraud/score.py "${streams[@]}"
