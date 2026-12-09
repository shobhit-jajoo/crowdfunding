#!/usr/bin/env bash
# Shared settings for the FundTrace three-org network scripts (ft-*.sh). Sourced, not run.
# Everything generated (crypto material, channel block, peer config, chaincode package) lives in
# $FT_RUN inside the WSL filesystem — never in the OneDrive repo.
HERE_FT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE_FT/_config.sh"

export FT_SRC="$REPO_DIR/fabric/network"            # repo-owned network config (yaml)
export FT_RUN="${FT_RUN:-$FABRIC_HOME/network}"     # runtime dir (generated, secret)
export FT_CHANNEL="${FT_CHANNEL:-fundtrace}"
export FT_CC_NAME="${FT_CC_NAME:-fundtrace}"
export FT_CC_POLICY="OutOf(2,'PlatformMSP.peer','VerificationMSP.peer','AuditorMSP.peer')"
export PATH="$FABRIC_SAMPLES/bin:$PATH"
export FABRIC_CFG_PATH="$FT_RUN/peercfg"

ORGS_DIR="$FT_RUN/organizations"
export ORDERER_CA="$ORGS_DIR/ordererOrganizations/fundtrace.net/tlsca/tlsca.fundtrace.net-cert.pem"
export ORDERER_TLS_DIR="$ORGS_DIR/ordererOrganizations/fundtrace.net/orderers/orderer.fundtrace.net/tls"
ORDERER_ARGS=(-o localhost:7050 --ordererTLSHostnameOverride orderer.fundtrace.net --tls --cafile "$ORDERER_CA")

FT_ORGS=(platform verification auditor)

org_msp()  { case "$1" in platform) echo PlatformMSP;; verification) echo VerificationMSP;; auditor) echo AuditorMSP;; *) die "unknown org $1";; esac; }
org_port() { case "$1" in platform) echo 7051;; verification) echo 8051;; auditor) echo 9051;; *) die "unknown org $1";; esac; }
org_dom()  { echo "$1.fundtrace.net"; }
peer_tls_ca() { echo "$ORGS_DIR/peerOrganizations/$(org_dom "$1")/peers/peer0.$(org_dom "$1")/tls/ca.crt"; }

# use_org <org> [Admin|User1] — point the peer CLI at that org's peer, acting as that identity.
use_org() {
  local org="$1" who="${2:-Admin}" dom
  dom="$(org_dom "$org")"
  export CORE_PEER_TLS_ENABLED=true
  export CORE_PEER_LOCALMSPID="$(org_msp "$org")"
  export CORE_PEER_ADDRESS="localhost:$(org_port "$org")"
  export CORE_PEER_TLS_ROOTCERT_FILE="$(peer_tls_ca "$org")"
  export CORE_PEER_MSPCONFIGPATH="$ORGS_DIR/peerOrganizations/$dom/users/$who@$dom/msp"
}

# --peerAddresses/--tlsRootCertFiles for every org (used by lifecycle commit).
all_peer_args() {
  local o
  for o in "${FT_ORGS[@]}"; do
    printf -- '--peerAddresses\nlocalhost:%s\n--tlsRootCertFiles\n%s\n' "$(org_port "$o")" "$(peer_tls_ca "$o")"
  done
}
