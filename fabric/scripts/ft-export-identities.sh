#!/usr/bin/env bash
# Copy each organization's CLIENT identity (User1 cert + private key) and its peer's TLS root CA into
# backend/.fabric/<org>/ so the backend can sign as that organization. backend/.fabric/ is gitignored.
# Admin keys are never exported (the backend does not administer the network).
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/_ft.sh"

DEST="${FT_IDENTITY_DEST:-$REPO_DIR/backend/.fabric}"
for org in "${FT_ORGS[@]}"; do
  dom="$(org_dom "$org")"
  msp="$ORGS_DIR/peerOrganizations/$dom/users/User1@$dom/msp"
  [[ -d "$msp" ]] || die "no identity for $org — run ft-network-up.sh first"
  mkdir -p "$DEST/$org"
  cp "$msp/signcerts/"*.pem "$DEST/$org/cert.pem"
  cp "$msp/keystore/"* "$DEST/$org/key.pem"
  cp "$(peer_tls_ca "$org")" "$DEST/$org/tlsca.crt"
  chmod 600 "$DEST/$org/key.pem" 2>/dev/null || true
  ok "$(org_msp "$org") client identity -> $DEST/$org"
done
