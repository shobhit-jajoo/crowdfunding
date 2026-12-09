# Phases 6 + 7: ledger sync, milestones, fund releases, explorer (design note)

Date: 2026-12-09 · Status: **implemented and verified** (see CLAUDE.md §7)

## Intent
Donors should be able to check that money left a campaign only after real progress, and that every step
was vouched for by the organization responsible for it. The ledger must stay correct when the Fabric
network is temporarily unreachable (WSL idle shutdown is common on this laptop).

## Decisions
| Topic | Decision | Who decided |
|---|---|---|
| Milestone approval | **Reviewers only**: an administrator approves or requests changes; no donor voting (`milestone_votes` unused) | owner |
| Who signs what | Submission, payout reference, completion: PlatformMSP. Decision: VerificationMSP (same org that approves campaigns) | Claude, consistent with Phase 5 role binding |
| Fund release | Always two-person (not only above a threshold): admin A records the payout reference, admin B ≠ A confirms; both need step-up | Claude (money-handling threat model) |
| Money movement | Never by the chain or by FundTrace: the payout is made via bank/UPI/payout rails and recorded by reference; only the amount + a hash go on chain | project rule (CLAUDE.md §5) |
| Caps | release ≤ milestone target; confirmed releases ≤ captured money; one live release per milestone; milestones in order | Claude |
| Plan | Milestones optional; if any exist, targets must equal the goal before the campaign is submitted | Claude |
| Evidence | Reuses the Phase 4 encrypted-document pipeline; milestone evidence is permanent (no delete) | Claude |
| Sync | Record first (DB), anchor immediately, retry later with per-record exponential backoff; preserve per-milestone order | Claude |
| Explorer | Read blocks via `qscc`; recompute header and data hashes in the backend rather than trusting the peer; public, rate-limited; non-public campaigns never linked | Claude |

## Approaches considered (sync)
1. **Synchronous only** (fail the request if Fabric is down). Simple, but approvals and payouts would
   become unavailable whenever WSL sleeps. Rejected.
2. **Outbox + worker (chosen).** `blockchain_records` already acted as an outbox. Storing the exact call
   (`anchor_args`) lets one generic worker retry every record type.
3. **Message queue (Kafka/Redis).** Adds infrastructure the laptop budget does not need. Rejected.

## Ordering guarantees
The chaincode enforces the business order across organizations: no decision without a submission, no
transfer without an approval. The backend therefore anchors a campaign's waiting records oldest-first
(`unanchoredFor`) and the worker skips a record while an earlier record of the same milestone is in
backoff. Records written in one transaction use `clock_timestamp()` so their relative order survives.
Without this, an old "changes requested" decision could be refused forever once a later approval landed.

## Verification
- Offline: `tests/milestone.test.js` (planning, ordering, evidence, review, step-up, maker-checker, DB
  triggers, caps, ledger + reconcile, completion, backoff schedule, explorer offline).
- Live (WSL): `tests/live/milestone-flow-live.mjs`, 32 checks (authorization of the 4 new writes, ordering,
  idempotency, cross-org reads, timeline).
- Live (Windows): `tests/live/app-live.mjs`, which covers the full API flow on the real network, the explorer's
  recomputed hashes, and an outage (two peers stopped) followed by worker recovery.

## Left open
Creator KYC before payouts, payout-API integration, refunds, donor voting and analytics charts are pending
(Phase 8 or later). The frontend for these phases is build-verified, not yet browser-tested.
