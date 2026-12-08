#!/usr/bin/env bash
# Deploy the custom FundTrace Node.js chaincode as a Chaincode-as-a-Service.
# Requires the network to be up (03-network-up.sh). Run as the normal user.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/_config.sh"

FT_CC_NAME="fundtrace"
SRC="$REPO_DIR/chaincode/fundtrace"
DEST="$FABRIC_HOME/chaincode/fundtrace"

[[ -f "$SRC/Dockerfile" ]] || die "chaincode source not found at $SRC (set REPO_DIR)"

log "Copying chaincode into WSL ($DEST) for a local, fast build context"
mkdir -p "$DEST"
# copy source only (never node_modules); CR-strip nothing (JS tolerates, but keep clean)
rm -rf "$DEST"/*
cp -r "$SRC/." "$DEST/"
rm -rf "$DEST/node_modules"

log "Pre-pulling node:20-alpine (build base)"
docker pull node:20-alpine

cd "$TEST_NETWORK"
log "Deploying '$FT_CC_NAME' chaincode as CCaaS to channel '$CHANNEL_NAME'"
./network.sh deployCCAAS -ccn "$FT_CC_NAME" -ccp "$DEST" -c "$CHANNEL_NAME"

log "Chaincode service containers"
docker ps --format '{{.Names}} | {{.Image}} | {{.Status}}' | grep -i "${FT_CC_NAME}_ccaas" || true
ok "FundTrace chaincode deployed on '$CHANNEL_NAME'."
