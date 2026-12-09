# FundTrace — Phase 8 security review (2026-12-09)

Scope: everything added in Phases 6 and 7 (ledger sync worker, milestones, fund releases, explorer, oversight UI)
plus the Phase 8 additions (refunds, data export, account deletion). Method: line-by-line review of the new
services/routes/migrations, an authorization walk of every new endpoint, an SQL-construction sweep, dependency
audits, and tests for each fix. The Phase 5 audit ([SECURITY-AUDIT-PHASE5.md](SECURITY-AUDIT-PHASE5.md)) and its
open items O1–O6 still apply.

## Findings

| # | Severity | Finding | Fix | Evidence |
|---|---|---|---|---|
| P8-1 | **High** | One bank/UPI transfer reference (UTR) could be recorded as the payout of several milestones or campaigns, so one real transfer could be counted more than once. | Migration 012: unique index on `lower(reference)` for live releases; a clear 409. | `phase8.test.js` *one payout reference cannot back two releases* |
| P8-2 | Medium | Evidence upload checked the milestone status and the 5-file cap **outside** a transaction. A file could land after `submit()` computed the submission commitment, so it would be on the milestone but not in the anchored hash, and concurrent uploads could exceed the cap. | Status and count re-checked inside the insert transaction under `SELECT … FOR UPDATE` on the milestone (the same lock `submit()` takes). | `phase8.test.js` *evidence cannot be added once a milestone is submitted*; code review |
| P8-3 | Medium | Reconciliation counted ledger entries per campaign against captured donations. The first refund would have made `/admin/reconcile` raise a false alarm, which wears down trust in the alarm. | Ledger count = captures − refunds. | `phase8.test.js` *refund … reconcile stays clean* |
| P8-4 | Low | Explorer `GET /explorer/tx/:id` mapped every ledger error to 404, so an outage looked like "this transaction does not exist". | Only Fabric's "not found" maps to 404; other errors return 502 and are logged. | live `app-live.mjs` *unknown transaction id → 404* |
| P8-5 | Medium (compliance) | No way for a user to obtain or delete their personal data (DPDP Act 2023). | `GET /auth/me/export`; `POST /auth/me/delete` (step-up, typed confirmation) anonymises the account. | `phase8.test.js` privacy tests |
| P8-6 | Info | Refunds did not exist (`refunded` status unused). | Admin + step-up refund via Razorpay with idempotency key, row locks, ledger entry, payout guard. | `phase8.test.js` refund tests |

## Authorization walk (new endpoints)

| Endpoint | Who | Extra guards |
|---|---|---|
| `GET /campaigns/:id/milestones` | anyone (public campaigns); owner/staff (drafts) | payout reference and actors staff-only |
| milestone plan CRUD | owning creator | draft/rejected only, caps |
| `POST …/:mid/evidence`, `…/submit` | owning creator | live campaign, order, row lock, permanent evidence |
| `POST …/:mid/review` | administrator (MFA) | submitted only |
| `POST …/:mid/release` | administrator (MFA) + step-up | approved milestone, ≤ target, ≤ raised, unique reference |
| `POST /admin/releases/:rid/confirm` | a **different** administrator + step-up | service check + DB `CHECK`, frozen after decision |
| `POST /admin/donations/:did/refund` | administrator + step-up | captured only, payout guard, idempotent at provider |
| `GET /admin/chain/status`, queues, reconcile | administrator or auditor (read-only) | — |
| `POST /admin/chain/retry` | administrator | audited |
| `/explorer/*` | public | 120 req / 15 min, non-public campaigns never linked, no tx arguments exposed |
| `GET /auth/me/export` | the user | 20 / 15 min, no secrets in the output |
| `POST /auth/me/delete` | the user (not staff) + step-up | refused while a campaign is pending/live |

Unauthorized variants of each are covered by `milestone.test.js` and `phase8.test.js`; the chaincode side by the
live authz matrix (54 checks) and `milestone-flow-live.mjs` (32 checks).

## Other checks

- **SQL construction:** every value is a bind parameter. The only interpolated fragments are constant column lists
  (`user.model.js`) and whitelisted column names (`campaign.model.js`), unchanged since the Phase 5 audit.
- **Money invariants** (DB + service + reconcile): releases ≤ raised, refunds never cut into paid-out money, each
  money movement is one hash-chained ledger entry written in the same transaction as the state change.
- **Dependencies:** `npm audit --omit=dev` reports 0 vulnerabilities in backend, frontend and chaincode.
- **Tests:** `npm test` 126/126. Line coverage 87.0% (`npm run test:coverage`). Fabric-facing modules are low
  offline by design and are covered by the live suites.

## Accepted / open

- **Refunds need one administrator, not two.** Money can only return to the original payment method, so it
  cannot be diverted. Fund releases, which pay a third party, keep the two-person rule.
- **Account deletion keeps the audit log's user id and IP addresses** of past security events (append-only;
  fraud-prevention and accountability retention). Session IP addresses are already minimised after 30 days.
- **Not built (Phase 8 leftovers):**
  - creator KYC before payouts (needs a real KYC provider);
  - payout-API integration and cooling-off periods;
  - Razorpay settlement reconciliation;
  - passkeys;
  - email verification;
  - an external penetration test.
- **The frontend for Phases 6–8 is build-verified only.** It has not been walked through in a browser.
