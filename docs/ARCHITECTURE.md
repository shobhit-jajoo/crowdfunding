# FundTrace — Architecture

## System overview

```
React (Vite) ──HTTPS/REST──> Node/Express backend
                               ├─ PostgreSQL 18      operational data (users, campaigns, donations, ledger, audit log)
                               ├─ Razorpay sandbox   INR payments (server-verified)
                               ├─ Crypto services    SHA-256, AES-256-GCM, Ed25519 receipts, Merkle trees
                               └─ Fabric Gateway ──> one gRPC/TLS connection PER ORGANIZATION
                                                      │
          ┌───────────────────────────────────────────┼───────────────────────────────────────────┐
          │                       Hyperledger Fabric 2.5 — channel `fundtrace`                    │
          │                                                                                         │
          │  PlatformMSP                 VerificationMSP                AuditorMSP                  │
          │  peer0.platform :7051        peer0.verification :8051       peer0.auditor :9051         │
          │  └ chaincode server          └ chaincode server             └ chaincode server          │
          │                                                                                         │
          │                     OrdererMSP — orderer.fundtrace.net :7050 (Raft)                     │
          └─────────────────────────────────────────────────────────────────────────────────────────┘
```

PostgreSQL holds operational data. Fabric holds **proofs**: SHA-256 commitments plus minimal metadata,
never PII, documents, bank details or keys. Off-chain rows and on-chain records are linked by id and hash.

## The three organizations

| Organization | MSP | What only it may write on the ledger | Backend action that triggers it |
|---|---|---|---|
| Platform Administrator | `PlatformMSP` | donation proofs, evidence-document hashes, Merkle batch roots, milestone submissions, payout references, campaign completion | payment capture, document upload, 15-min batch job, creator submits a milestone, second admin confirms a payout |
| Campaign Verification | `VerificationMSP` | campaign approval commitments, milestone decisions (approved / changes requested) | an administrator approves a campaign or reviews a milestone |
| Independent Auditor | `AuditorMSP` | audit-log head anchors | hourly job, `npm run maintenance`, `POST /api/admin/audit/anchor` |

All three orgs may **read** everything. The orderer org is not a channel member and can do neither.

### How authority is enforced (three layers)

1. **Signing identity.** `backend/src/fabric/fabricService.js#TX_ORG` maps each chaincode function to an org.
   The backend signs with that org's client certificate (`backend/.fabric/<org>/`) and connects to that
   org's own peer as its gateway.
2. **Chaincode authorization (default-deny).** `chaincode/fundtrace/lib/access.js` runs in
   `beforeTransaction` on every endorsing peer. It checks the submitter's MSP id and certificate role
   (`client`/`admin` only; peer and orderer certificates can never write). Unknown functions are refused. Every record
   stores `submitterMsp`, so the ledger itself says which organization vouched for a fact.
3. **Endorsement policy** `OutOf(2, PlatformMSP.peer, VerificationMSP.peer, AuditorMSP.peer)`. A write
   commits only with endorsements from two different organizations' peers. Even the platform cannot
   write alone, and losing any one org's peer does not stop the network.

Channel governance (`fabric/network/configtx.yaml`): config changes and chaincode upgrades require a
**majority of org admins**.

A unit test keeps layers 1 and 2 from drifting apart: `tests/orgs.test.js` imports the chaincode's
policy and asserts the backend signs every write with the org the chaincode allows.

## Audit-log anchoring (external tamper evidence)

`audit_log` is hash-chained and append-only in Postgres. A database superuser could still rebuild it
consistently, so the Auditor org periodically commits the chain **head** to Fabric:

- **Stream** = the audit chain's genesis hash. **Scope** = the deployment (`AUDIT_ANCHOR_SCOPE`, default the
  database name), stored in each anchor's on-chain metadata.
- The chaincode refuses a lower `seq` (**rollback**) and a second hash for the same `seq` (**fork**).
- `GET /api/admin/audit/anchors` re-verifies the whole chain. It compares every anchor with the DB and the
  ledger, and fails if the ledger is ahead of the DB or holds another stream of this deployment that is not
  in `AUDIT_ANCHOR_RETIRED_STREAMS`. That last check is what catches a wholesale rewrite.

## Milestones and fund releases (Phase 7)

Reviewers-only model (owner's decision): an administrator reviews milestone evidence; donors do not vote.

```
creator: plan milestones (draft) ─ targets must add up to the goal before submission
creator: upload evidence (encrypted, hash anchored) ─ submit #n ──▶ RegisterMilestoneSubmission  (PlatformMSP)
admin:   approve / request changes ─────────────────────────────▶ RecordMilestoneDecision       (VerificationMSP)
admin A: record payout reference (UTR), step-up ─ admin B ≠ A confirms, step-up
         └ one DB transaction: release confirmed, milestone released, negative ledger entry
           ──────────────────────────────────────────────────────▶ RecordFundTransfer            (PlatformMSP)
all milestones released ────────────────────────────────────────▶ RecordCampaignCompletion      (PlatformMSP)
```

- **Ledger-enforced order.** The chaincode refuses a decision without a registered submission of the same
  campaign, a second approval, a transfer without an approval (or a second transfer per milestone), and a
  completion for a campaign never approved on the ledger. A transfer record stores the approving tx id.
- **Money never moves through the chain.** The payout is made through bank/UPI/payout rails; FundTrace records
  its reference. Only the amount and a hash go on chain; the reference itself is staff-only.
- **Caps** (re-checked under row locks when confirming): amount ≤ milestone target; confirmed total ≤ money
  captured. The database also enforces requester ≠ confirmer and freezes a release once decided.

## Ledger sync worker (Phase 6)

Every write is stored first in `blockchain_records` (with the exact chaincode call in `anchor_args`) and then
attempted immediately. Anything that fails (peer down, WSL asleep) is retried by `chainSync.retryBacklog`
every `CHAIN_SYNC_INTERVAL_MINUTES` (default 2) and in `npm run maintenance`, with per-record exponential
backoff (2, 4, 8 … 60 min). Records go in creation order and never jump ahead of an earlier record for the
same milestone, so the ledger sees events in the order they happened. A pass stops early on connectivity
errors. `GET /api/admin/chain/status` shows each org's peer reachability (WhoAmI), chain height, the backlog
and whether writes can commit (≥ 2 orgs reachable). Verified live: with two peers stopped an approval is
accepted and queued, and commits once they return.

## Explorer (Phase 7)

`/api/explorer/*` reads blocks through the peers' `qscc` system chaincode and decodes them with
`@hyperledger/fabric-protos`. The backend **recomputes** each block header hash
(SHA-256 of DER `{number, previous_hash, data_hash}`) and each data hash (SHA-256 of the transactions),
and checks every block's `previous_hash` against the recomputed hash of the block before it. It reports the
submitting org, endorsing orgs, validation code and function of each transaction, and links a transaction to
its FundTrace record only if that campaign is public. Blocks are cached in memory (immutable).

## Deployment on this laptop (resource budget)

- Runs in WSL2 Ubuntu under Docker Engine 29: 1 orderer, 3 peers (LevelDB) and 3 chaincode servers, with no CAs.
  Measured use is about 270 MiB in total; the memory caps add up to about 1.9 GB.
- Chaincode is deployed as a service (CCaaS) because Docker 29 broke the peer's built-in builder. One
  package ID serves all orgs via the `{{.peername}}` address template.
- Host ports bind to `127.0.0.1` only. Windows reaches them through WSL's localhost forwarding while
  the WSL VM is awake.

## Honest limitations (single-machine demo)

- One backend holds the client keys of all three organizations, so a compromised backend could sign as
  any of them. In production each organization runs its own gateway service with its own keys (Fabric
  CA + HSM/KMS), and Verification/Auditor actions come from those organizations' own staff and systems.
- One Raft orderer (no ordering fault tolerance); identities from `cryptogen`; peer ↔ chaincode traffic
  without TLS inside the private Docker network. See open items O1–O6 in
  [SECURITY-AUDIT-PHASE5.md](SECURITY-AUDIT-PHASE5.md).
- Fund release is never automated by the chain. The ledger records approvals and references only.
