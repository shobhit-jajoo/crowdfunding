#!/usr/bin/env bash
# Run every Fabric-only live suite INSIDE WSL (network up + chaincode deployed + identities exported).
# The database-backed suite (app-live.mjs) runs on Windows: `npm run test:live:app`.
cd "$(dirname "$0")/../.."
rc=0
for t in authz-matrix-live fabric-client-live donation-proof-live document-hash-live merkle-live audit-chain-live milestone-flow-live; do
  echo "== $t"
  node "tests/live/$t.mjs" || rc=1
done
exit $rc
