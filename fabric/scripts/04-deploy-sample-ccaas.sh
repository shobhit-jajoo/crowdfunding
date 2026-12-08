#!/usr/bin/env bash
# Stage 4 — deploy the asset-transfer-basic sample chaincode as a Chaincode-as-a-Service (CCaaS).
#
# WHY CCaaS: this machine runs Docker Engine 29.x, whose build API is incompatible with Fabric 2.5's
# peer-side built-in chaincode builder (peer fails with "write unix @->/run/docker.sock: broken pipe").
# CCaaS runs the chaincode as its own container the peer reaches over gRPC; the image is built with the
# host's working buildkit. This is also the model FundTrace's Node.js chaincode will use.
#
# Run as the normal user, with the network already up (stage 3):  bash 04-deploy-sample-ccaas.sh
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/_config.sh"

log "Pre-pulling golang:alpine (build base for the CCaaS image)"
docker pull golang:alpine

cd "$TEST_NETWORK"
log "Deploying '$CC_NAME' as CCaaS from $CC_SRC_PATH"
./network.sh deployCCAAS -ccn "$CC_NAME" -ccp "$CC_SRC_PATH" -c "$CHANNEL_NAME"

log "Chaincode service containers"
docker ps --format '{{.Names}} | {{.Image}} | {{.Status}}' | grep -i ccaas || true
ok "Chaincode '$CC_NAME' deployed on channel '$CHANNEL_NAME'."
