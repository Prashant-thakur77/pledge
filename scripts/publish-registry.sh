#!/usr/bin/env bash
# Publishes the registry's code and name on the Stellar Registry of testnet.
# Needs `stellar-registry-cli` and STELLAR_ACCOUNT, the deployer's key.
# The code is published by its hash, because the binary and the metadata
# together are too large for one transaction. Run scripts/deploy.ts first.
set -euo pipefail
cd "$(dirname "$0")/.."
version="${1:-1.0.0}"
field() { node -p "require('./deployments/testnet.json').$1"; }
stellar registry publish-hash --network testnet --wasm-hash "$(field wasm_hash)" --wasm-name unverified/pledge-registry --version "$version"
stellar registry register-contract --network testnet --contract-name unverified/pledge \
  --contract-address "$(field registry)" --owner "$(field roles.deployer)"
