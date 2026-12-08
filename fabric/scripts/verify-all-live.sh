#!/usr/bin/env bash
# One-shot: fresh network + deploy FundTrace chaincode + every live suite, in ONE WSL session
# (WSL idle-shutdown stops the containers between separate sessions).
set -e
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
bash "$HERE/03-network-up.sh" | tail -2
bash "$HERE/deploy-fundtrace-ccaas.sh" | tail -2
set +e
bash "$HERE/../../backend/tests/live/run-all.sh"
