# Phase 5 — Three-organization FundTrace network (design)

Status: approved by the project owner on 2026-12-09 (Option B: role-bound organizations).

## Intent
Replace the borrowed `fabric-samples` test network (Org1/Org2, `mychannel`) with FundTrace's own permissioned
network of three organizations. Each organization must hold real, separately enforced authority, so that
"Campaign Verification approved this campaign" is a statement the ledger itself vouches for, and not just
something the platform claims.

## Goals
- Three application orgs, each with its own MSP, peer, chaincode server and client identity:
  - **PlatformMSP** (Platform Administrator): donation proofs, evidence-document hashes, Merkle batch roots.
  - **VerificationMSP** (Campaign Verification): campaign approval commitments.
  - **AuditorMSP** (Independent Auditor): audit-log head anchors (external tamper evidence for `audit_log`).
- Organization-level authorization **inside chaincode**: every write checks the submitting identity's MSP. Reads are
  open to all three member orgs.
- **Endorsement policy**: `OutOf(2, PlatformMSP.peer, VerificationMSP.peer, AuditorMSP.peer)`. No single org (even
  the platform) can write alone, and the network still accepts writes if one peer is down.
- The backend holds one signing identity per org. Each chaincode function is routed to the identity of the org
  that owns it.
- A live test matrix covers authorized and unauthorized calls for all three orgs, single-org endorsement rejection,
  non-member rejection and one-peer-down tolerance.
- Phase 5 remainder: periodic audit-chain head anchoring + a production security audit.

## Non-goals / anti-goals
- No Fabric CA in dev (RAM). Identities come from `cryptogen`. The production path (Fabric CA per org, HSM-held
  keys) is documented, not built.
- No crypto payments, no PII on chain.
- The organizations do not yet run on separate machines. On this laptop a single backend holds all three
  identities. The docs state this plainly. It must not be presented as three independent operators.

## Approaches considered
- **A. Witnesses only:** 2-of-3 endorsement, with the backend signing everything as Platform. Simpler, but org roles
  are cosmetic. Rejected.
- **B. Role-bound (chosen):** chaincode checks the caller's MSP per function, there is one identity per org, and
  2-of-3 endorsement.
- **Using `fabric-samples` addOrg3:** fast, but keeps the Org1/Org2 naming and test-network coupling. Rejected in
  favour of repo-owned config (`fabric/network/`).

## Resource budget (7.6 GB laptop)
There is 1 orderer (single-node Raft), 3 peers (LevelDB, no CouchDB), 3 chaincode containers and no CAs. Each
container has a memory cap (caps add up to about 1.9 GB; measured use is about 270 MiB).

## Builder's calls
- Domain `fundtrace.net`, channel `fundtrace`. Ports: orderer 7050 (admin 7053), peers 7051/8051/9051.
- CCaaS with the peer-name template (`{{.peername}}_fundtrace_ccaas:9999`), so one package ID serves all orgs.
- Chaincode-server TLS is off inside the private Docker network (ports not published). This is listed as a hardening item.
- Audit anchors are keyed by a *stream* (the audit log's genesis entry hash), and `seq` must never decrease within a
  stream. A rolled-back or forked audit log is then rejected by the chaincode.
