#!/usr/bin/env bash
# Stage 5 — execute transactions and query the ledger to prove the deployment works end-to-end.
# Requires network up (stage 3) and chaincode deployed (stage 4).
# Run as the normal user:  bash 05-verify-e2e.sh
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$HERE/_config.sh"
cd "$TEST_NETWORK"

export PATH="$PWD/../bin:$PATH"
export FABRIC_CFG_PATH="$PWD/../config/"
ORDERER_CA="$PWD/organizations/ordererOrganizations/example.com/orderers/orderer.example.com/msp/tlscacerts/tlsca.example.com-cert.pem"
ORG1_CA="$PWD/organizations/peerOrganizations/org1.example.com/peers/peer0.org1.example.com/tls/ca.crt"
ORG2_CA="$PWD/organizations/peerOrganizations/org2.example.com/peers/peer0.org2.example.com/tls/ca.crt"
export CORE_PEER_TLS_ENABLED=true
export CORE_PEER_LOCALMSPID="Org1MSP"
export CORE_PEER_TLS_ROOTCERT_FILE="$ORG1_CA"
export CORE_PEER_MSPCONFIGPATH="$PWD/organizations/peerOrganizations/org1.example.com/users/Admin@org1.example.com/msp"
export CORE_PEER_ADDRESS=localhost:7051

invoke() {
  peer chaincode invoke -o localhost:7050 --ordererTLSHostnameOverride orderer.example.com \
    --tls --cafile "$ORDERER_CA" -C "$CHANNEL_NAME" -n "$CC_NAME" \
    --peerAddresses localhost:7051 --tlsRootCertFiles "$ORG1_CA" \
    --peerAddresses localhost:9051 --tlsRootCertFiles "$ORG2_CA" \
    -c "$1"
}

log "InitLedger (write, endorsed by Org1 + Org2)"; invoke '{"function":"InitLedger","Args":[]}'; sleep 3
log "GetAllAssets (read)";                          peer chaincode query -C "$CHANNEL_NAME" -n "$CC_NAME" -c '{"Args":["GetAllAssets"]}'
log "CreateAsset fundtrace1 (write)";               invoke '{"function":"CreateAsset","Args":["fundtrace1","blue","10","FundTrace","500"]}'; sleep 3
log "ReadAsset fundtrace1 (read)";                  peer chaincode query -C "$CHANNEL_NAME" -n "$CC_NAME" -c '{"Args":["ReadAsset","fundtrace1"]}'
ok "End-to-end verified: deploy -> write -> commit -> read."
