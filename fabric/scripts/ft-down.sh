#!/usr/bin/env bash
# Tear down the FundTrace network: containers, ledger volumes, chaincode servers and generated crypto.
# This DESTROYS the ledger. Run inside WSL.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/_ft.sh"

log "Removing chaincode servers"
docker rm -f $(docker ps -aq --filter "name=_${FT_CC_NAME}_ccaas") >/dev/null 2>&1 || true

log "Stopping orderer + peers and deleting ledger volumes"
FT_RUN="$FT_RUN" docker compose -f "$FT_SRC/compose.yaml" down -v --remove-orphans 2>&1 | grep -v -i warn || true

log "Deleting generated crypto material + channel artifacts ($FT_RUN)"
rm -rf "$FT_RUN"
ok "FundTrace network removed."
