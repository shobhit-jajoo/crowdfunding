#!/usr/bin/env bash
# One-shot verification of the FundTrace three-org network, in ONE WSL session
# (WSL idle-shutdown would stop the containers between separate sessions):
#   fresh network -> deploy chaincode -> export identities -> every Fabric live suite.
# From Windows:  MSYS_NO_PATHCONV=1 wsl -d Ubuntu -- bash /mnt/c/.../crowdfunding/fabric/scripts/verify-all-live.sh [--keep]
#   --keep   reuse the running network instead of rebuilding it from a new genesis block
set -e
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ "${1:-}" == "--keep" ]]; then
  bash "$HERE/ft-network-up.sh" | tail -1
else
  bash "$HERE/ft-network-up.sh" --fresh | tail -1
fi
bash "$HERE/ft-deploy-chaincode.sh" | tail -5
bash "$HERE/ft-export-identities.sh"
set +e
bash "$HERE/../../backend/tests/live/run-all.sh"
