#!/usr/bin/env bash
# Bring up the FundTrace three-organization network and create the `fundtrace` channel.
#   bash ft-network-up.sh            # reuse existing crypto + ledgers if present (restart)
#   bash ft-network-up.sh --fresh    # DESTROY ledgers + crypto and start from a new genesis block
# Run inside WSL as the normal (docker-group) user.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/_ft.sh"

FRESH=false
[[ "${1:-}" == "--fresh" ]] && FRESH=true
compose() { FT_RUN="$FT_RUN" docker compose -f "$FT_SRC/compose.yaml" "$@"; }

if $FRESH; then
  log "Fresh start: removing the FundTrace network, its ledgers and generated crypto"
  bash "$HERE/ft-down.sh" >/dev/null 2>&1 || true
fi

if [[ ! -d "$ORGS_DIR" ]]; then
  log "Generating identities (cryptogen, NodeOUs) -> $ORGS_DIR"
  mkdir -p "$FT_RUN" && chmod 700 "$FT_RUN"
  cryptogen generate --config="$FT_SRC/crypto-config.yaml" --output="$ORGS_DIR" >/dev/null
  find "$ORGS_DIR" -name '*_sk' -o -name 'priv_sk' -o -name '*.key' | xargs chmod 600

  log "Generating the channel genesis block (configtxgen, profile FundTraceChannel)"
  cp "$FT_SRC/configtx.yaml" "$FT_RUN/configtx.yaml"
  mkdir -p "$FT_RUN/channel-artifacts"
  FABRIC_CFG_PATH="$FT_RUN" configtxgen -profile FundTraceChannel \
    -outputBlock "$FT_RUN/channel-artifacts/$FT_CHANNEL.block" -channelID "$FT_CHANNEL" 2>&1 | tail -1
fi

# Peer config: Fabric's stock core.yaml (already lists the ccaas external builder). Env vars override the rest.
mkdir -p "$FT_RUN/peercfg"
cp "$TEST_NETWORK/compose/docker/peercfg/core.yaml" "$FT_RUN/peercfg/core.yaml"

log "Starting orderer + 3 peers"
compose up -d 2>&1 | grep -v -i 'warn' || true
sleep 4

if ! osnadmin channel list -o localhost:7053 --ca-file "$ORDERER_CA" \
      --client-cert "$ORDERER_TLS_DIR/server.crt" --client-key "$ORDERER_TLS_DIR/server.key" 2>/dev/null | grep -q "\"$FT_CHANNEL\""; then
  log "Orderer joins channel '$FT_CHANNEL'"
  osnadmin channel join --channelID "$FT_CHANNEL" --config-block "$FT_RUN/channel-artifacts/$FT_CHANNEL.block" \
    -o localhost:7053 --ca-file "$ORDERER_CA" --client-cert "$ORDERER_TLS_DIR/server.crt" --client-key "$ORDERER_TLS_DIR/server.key" >/dev/null
  sleep 3
fi

for org in "${FT_ORGS[@]}"; do
  use_org "$org"
  if peer channel list 2>/dev/null | grep -qx "$FT_CHANNEL"; then
    ok "peer0.$org already on '$FT_CHANNEL'"
    continue
  fi
  log "peer0.$org joins '$FT_CHANNEL'"
  for i in 1 2 3 4 5; do
    peer channel join -b "$FT_RUN/channel-artifacts/$FT_CHANNEL.block" >/dev/null 2>&1 && break
    sleep 2
  done
  peer channel list 2>/dev/null | grep -qx "$FT_CHANNEL" || die "peer0.$org failed to join $FT_CHANNEL"
  ok "peer0.$org joined"
done

docker ps --filter network=fundtrace_net --format '{{.Names}} | {{.Status}}'
ok "FundTrace network up: channel '$FT_CHANNEL' with PlatformMSP, VerificationMSP, AuditorMSP."
