#!/usr/bin/env bash
# Stage 3 — bring up the Fabric test network (Orderer + Org1 + Org2 + per-org CAs) and create a channel.
# Run as the normal user:  bash 03-network-up.sh
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/_config.sh"
cd "$TEST_NETWORK"

log "Tearing down any previous network"
./network.sh down >/dev/null 2>&1 || true

log "Bringing up network + creating channel '$CHANNEL_NAME' (with Fabric CAs)"
./network.sh up createChannel -ca -c "$CHANNEL_NAME"

log "Running containers"
docker ps --format '{{.Names}}  |  {{.Image}}  |  {{.Status}}'
ok "Network up. Channel '$CHANNEL_NAME' created and joined by Org1 + Org2."
