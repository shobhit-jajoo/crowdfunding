#!/usr/bin/env bash
# Deploy (or upgrade) the FundTrace chaincode on the three-org network as Chaincode-as-a-Service.
#   bash ft-deploy-chaincode.sh
# Steps: package (ccaas) -> install on all 3 peers -> build image -> run one chaincode server per org
#        -> each org approves the definition (with the 2-of-3 endorsement policy) -> commit -> verify.
# Re-running upgrades the definition (sequence + 1). Run inside WSL after ft-network-up.sh.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/_ft.sh"

SRC="$REPO_DIR/chaincode/$FT_CC_NAME"
[[ -f "$SRC/Dockerfile" ]] || die "chaincode source not found at $SRC"
VERSION="$(jq -r .version "$SRC/package.json")"
LABEL="${FT_CC_NAME}_${VERSION}"
IMAGE="${FT_CC_NAME}_ccaas:${VERSION}"
PKG_DIR="$FT_RUN/chaincode"
PKG="$PKG_DIR/$LABEL.tar.gz"

log "Packaging $LABEL (type ccaas; each peer dials {{.peername}}_${FT_CC_NAME}_ccaas:9999)"
rm -rf "$PKG_DIR/build" && mkdir -p "$PKG_DIR/build/src"
cat > "$PKG_DIR/build/src/connection.json" <<EOF
{ "address": "{{.peername}}_${FT_CC_NAME}_ccaas:9999", "dial_timeout": "10s", "tls_required": false }
EOF
printf '{ "type": "ccaas", "label": "%s" }\n' "$LABEL" > "$PKG_DIR/build/metadata.json"
# Deterministic tarballs -> stable package id for the same version (re-runs are idempotent).
TAR=(tar --sort=name --mtime='2026-01-01 00:00Z' --owner=0 --group=0 --numeric-owner)
"${TAR[@]}" -C "$PKG_DIR/build/src" -czf "$PKG_DIR/build/code.tar.gz" connection.json
"${TAR[@]}" -C "$PKG_DIR/build" -czf "$PKG" metadata.json code.tar.gz
PACKAGE_ID="$(peer lifecycle chaincode calculatepackageid "$PKG")"
ok "package id $PACKAGE_ID"

for org in "${FT_ORGS[@]}"; do
  use_org "$org"
  if peer lifecycle chaincode queryinstalled 2>/dev/null | grep -q "$PACKAGE_ID"; then
    ok "already installed on peer0.$org"
  else
    peer lifecycle chaincode install "$PKG" >/dev/null 2>&1 || die "install failed on peer0.$org"
    ok "installed on peer0.$org"
  fi
done

log "Building chaincode image $IMAGE (host buildkit; peers never touch docker.sock)"
BUILD="$FABRIC_HOME/chaincode-build/$FT_CC_NAME"
rm -rf "$BUILD" && mkdir -p "$BUILD"
cp -r "$SRC/package.json" "$SRC/package-lock.json" "$SRC/index.js" "$SRC/lib" "$SRC/Dockerfile" "$SRC/.dockerignore" "$BUILD/"
docker build -q -t "$IMAGE" "$BUILD" >/dev/null || die "image build failed"
ok "image built"

log "Starting one chaincode server per organization"
for org in "${FT_ORGS[@]}"; do
  name="peer0${org}_${FT_CC_NAME}_ccaas"
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker run -d --name "$name" --hostname "$name" --network fundtrace_net \
    --restart unless-stopped --memory 160m --read-only --tmpfs /tmp:size=16m \
    --cap-drop ALL --security-opt no-new-privileges:true \
    -e CHAINCODE_SERVER_ADDRESS=0.0.0.0:9999 -e CHAINCODE_ID="$PACKAGE_ID" \
    "$IMAGE" >/dev/null
  ok "$name running"
done

use_org platform
CURRENT_SEQ="$(peer lifecycle chaincode querycommitted -C "$FT_CHANNEL" -n "$FT_CC_NAME" -O json 2>/dev/null | jq -r '.sequence // 0' || echo 0)"
SEQ=$((CURRENT_SEQ + 1))
log "Approving definition $FT_CC_NAME v$VERSION sequence $SEQ, endorsement policy $FT_CC_POLICY"
for org in "${FT_ORGS[@]}"; do
  use_org "$org"
  peer lifecycle chaincode approveformyorg "${ORDERER_ARGS[@]}" -C "$FT_CHANNEL" -n "$FT_CC_NAME" \
    --version "$VERSION" --package-id "$PACKAGE_ID" --sequence "$SEQ" \
    --signature-policy "$FT_CC_POLICY" >/dev/null 2>&1 || die "approve failed for $org"
  ok "$(org_msp "$org") approved"
done

use_org platform
peer lifecycle chaincode checkcommitreadiness -C "$FT_CHANNEL" -n "$FT_CC_NAME" --version "$VERSION" \
  --sequence "$SEQ" --signature-policy "$FT_CC_POLICY" -O json | jq -c .approvals

log "Committing the definition (endorsed by all three orgs)"
mapfile -t PEER_ARGS < <(all_peer_args)
peer lifecycle chaincode commit "${ORDERER_ARGS[@]}" -C "$FT_CHANNEL" -n "$FT_CC_NAME" \
  --version "$VERSION" --sequence "$SEQ" --signature-policy "$FT_CC_POLICY" "${PEER_ARGS[@]}" >/dev/null 2>&1 \
  || die "commit failed"

peer lifecycle chaincode querycommitted -C "$FT_CHANNEL" -n "$FT_CC_NAME" -O json | jq -c '{version, sequence, approvals}'

log "Smoke test: WhoAmI from each organization's client identity"
for org in "${FT_ORGS[@]}"; do
  use_org "$org" User1
  for i in 1 2 3 4 5 6; do
    out="$(peer chaincode query -C "$FT_CHANNEL" -n "$FT_CC_NAME" -c '{"Args":["WhoAmI"]}' 2>&1)" && break
    sleep 3
  done
  echo "  $org -> $out"
done
ok "FundTrace chaincode v$VERSION (sequence $SEQ) is live on '$FT_CHANNEL'."
