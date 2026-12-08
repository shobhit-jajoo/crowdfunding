#!/usr/bin/env bash
# Stage 2 — download Hyperledger Fabric (binaries + docker images + fabric-samples) into $FABRIC_HOME.
# Run as the normal user (member of the docker group), NOT root:  bash 02-download-fabric.sh
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/_config.sh"

log "Downloading Fabric $FABRIC_VERSION (CA $FABRIC_CA_VERSION) into $FABRIC_HOME"
mkdir -p "$FABRIC_HOME"
cd "$FABRIC_HOME"

if [[ ! -f install-fabric.sh ]]; then
  curl -sSLO https://raw.githubusercontent.com/hyperledger/fabric/main/scripts/install-fabric.sh
  chmod +x install-fabric.sh
fi
./install-fabric.sh --fabric-version "$FABRIC_VERSION" --ca-version "$FABRIC_CA_VERSION" docker samples binary

log "Verification"
"$FABRIC_SAMPLES/bin/peer" version | head -4
docker images | grep -i hyperledger | sort
[[ -d "$TEST_NETWORK" ]] && ok "test-network present" || die "test-network missing"
