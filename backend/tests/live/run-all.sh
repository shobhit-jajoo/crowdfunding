#!/usr/bin/env bash
# Run every live Fabric suite (inside WSL, network up + chaincode deployed).
cd "$(dirname "$0")/../.."
rc=0
for t in fabric-client-live donation-proof-live document-hash-live merkle-live; do
  echo "== $t"
  node "tests/live/$t.mjs" || rc=1
done
exit $rc
