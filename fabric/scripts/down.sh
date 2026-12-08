#!/usr/bin/env bash
# Tear down the Fabric network and any CCaaS chaincode containers (frees RAM).
# Run as the normal user:  bash down.sh
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/_config.sh"
cd "$TEST_NETWORK"
./network.sh down >/dev/null 2>&1 || true
docker ps -aq --filter 'name=_ccaas' | xargs -r docker rm -f >/dev/null 2>&1 || true
ok "Network down. Fabric containers running: $(docker ps -q | wc -l)"
