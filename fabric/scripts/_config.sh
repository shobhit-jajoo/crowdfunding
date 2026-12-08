#!/usr/bin/env bash
# Shared configuration for all FundTrace Fabric scripts.
# Sourced by the other scripts. Run everything inside WSL2 Ubuntu.
set -euo pipefail

# The FundTrace git repo, seen from WSL (it lives on the Windows drive, OneDrive folder).
# Override with REPO_DIR=... if your path differs.
export REPO_DIR="${REPO_DIR:-/mnt/c/Users/jajoo/OneDrive/Dokumen/allfolders/crowdfunding}"

# Where Fabric (binaries + fabric-samples) lives in the WSL Linux filesystem.
# Kept out of the OneDrive repo on purpose (heavy + crypto material).
export FABRIC_HOME="${FABRIC_HOME:-$HOME/fundtrace}"
export FABRIC_SAMPLES="$FABRIC_HOME/fabric-samples"
export TEST_NETWORK="$FABRIC_SAMPLES/test-network"

# Pinned versions (reproducibility).
export FABRIC_VERSION="${FABRIC_VERSION:-2.5.10}"
export FABRIC_CA_VERSION="${FABRIC_CA_VERSION:-1.5.13}"

# Channel + sample chaincode used for verification.
export CHANNEL_NAME="${CHANNEL_NAME:-mychannel}"
export CC_NAME="${CC_NAME:-basic}"
# chaincode-external is required because we deploy via CCaaS (see fabric/README.md).
export CC_SRC_PATH="${CC_SRC_PATH:-../asset-transfer-basic/chaincode-external}"

log()  { printf '\n\033[1;34m==>\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m[ok]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[fatal]\033[0m %s\n' "$*" >&2; exit 1; }
