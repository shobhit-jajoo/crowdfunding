# FundTrace — Database Design

PostgreSQL 18. Schema defined in [`backend/src/db/migrations/001_init.sql`](../backend/src/db/migrations/001_init.sql)
and applied by the runner in [`backend/src/db/migrate.js`](../backend/src/db/migrate.js).

## Conventions
- **Primary keys:** `UUID` (`gen_random_uuid()`), opaque and non-enumerable.
- **Money:** stored as `BIGINT` **paise** (INR × 100) — never floating point.
- **Time:** `TIMESTAMPTZ`, defaulting to `now()`; `updated_at` maintained by a trigger.
- **Enumerations:** native PostgreSQL `ENUM` types (listed below).
- **Email uniqueness:** case-insensitive via a unique index on `lower(email)`.
- **On-chain linkage:** application rows carry no chain data directly; the `blockchain_records`
  table links each anchored event to its Fabric transaction via a payload hash.

## Tables

| Table | Purpose | Key relationships |
|---|---|---|
| `users` | Accounts + role (contributor / campaign_creator / administrator / auditor) | — |
| `campaigns` | Fundraisers: goal, category, status, deadline, approval | `creator_id`, `approved_by` → `users` |
| `documents` | Metadata for uploaded files: **SHA-256**, optional **AES-256-GCM** IV/tag, storage key | → `campaigns`, `milestones`, `users` |
| `donations` | Payments via sandbox; status advances only server-side | → `campaigns`, `users`; `provider_payment_id` **UNIQUE** (dedup) |
| `milestones` | Per-campaign funding stages with target + status; (011) `evidence_note`, `submission_count`, `reviewed_by`, `review_comment` | → `campaigns`; unique `(campaign_id, seq)` |
| `milestone_votes` | Reserved for donor voting — **unused** (owner chose the reviewers-only model) | → `milestones`, `users` |
| `fund_releases` | (011) Payout records: `amount`, `method` (bank_transfer/upi/payout_api), `reference`, `status` (requested → confirmed \| cancelled), requester/confirmer. CHECK confirmer ≠ requester; one live release per milestone; trigger forbids DELETE and any change once decided, and keeps amount/reference immutable. | → `campaigns`, `milestones`, `users` |
| `ledger_entries` | Append-only, hash-chained money ledger. (011) `funds_released` entries: negative amount, `release_id` (unique), no donation. `release_id` appended to the hashed payload (`concat_ws` skips NULLs, so older hashes are unchanged). | → `campaigns`, `donations`, `fund_releases` |
| (012) | `donations.{refund_provider_id (unique), refund_reason, refunded_by, refunded_at}`; `users.deleted_at` (anonymised accounts); unique live payout reference `fund_releases(lower(reference))`. | — |
| (013) | `webauthn_credentials` (passkey public keys: `credential_id` unique, `public_key`, `counter`, `transports`, `device_type`, `backed_up`, `name`; cascade on user), `webauthn_challenges` (single-use, purpose register/login/reauth, expiry), `email_tokens` (SHA-256 of verification tokens, bound to the address, expiry, `used_at`). | → `users` |
| `blockchain_records` | One row per anchored event: payload hash + Fabric tx id / block / status. (011) `release_id`, `anchor_args` (exact chaincode call, for retries), `attempts` + `next_attempt_at` (retry backoff) | → `campaigns`, `donations`, `milestones`, `documents`, `fund_releases` |
| `audit_log` | Append-only, hash-chained trail of privileged actions | → `users` (actor) |
| `audit_anchors` | (migration 010) Audit-log head hashes anchored on Fabric by the Auditor org: `stream_id` (genesis hash), `seq`, `head_hash`, tx/block/`fabric_msp_id`. `stream_id`/`seq`/`head_hash` immutable; no delete/truncate (trigger). | — |
| `schema_migrations` | Applied migration filenames | — |

## Enum types
- `user_role` — contributor, campaign_creator, administrator, auditor
- `campaign_category` — medical, education, social, startup, environment, community
- `campaign_status` — draft, pending_approval, approved, rejected, active, completed, cancelled
- `donation_status` — created, authorized, captured, failed, refunded
- `milestone_status` — planned, submitted, under_review, approved, rejected, released
- `vote_choice` — approve, reject
- `chain_record_type` — campaign_registered, campaign_approved, donation_proof, milestone_submitted,
  milestone_approved, fund_transfer_ref, campaign_completed, document_hash, milestone_rejected (011)
- `release_status` — requested, confirmed, cancelled (011)
- `chain_commit_status` — pending, committed, failed

## Relationship sketch
```
users ──< campaigns ──< milestones ──< milestone_votes
  │           │              │
  │           ├──< donations  │
  │           └──< documents >─┘
  │
  └──< audit_log

blockchain_records ─> {campaigns | donations | milestones | documents}   (nullable FKs)
```

## Integrity & security notes
- All writes use **parameterized queries** (`backend/src/db/pool.js` `query()` / `withTransaction()`).
- Passwords are stored only as bcrypt hashes (`password_hash`); plaintext never persisted.
- No private documents, PII, bank details or keys are ever written to the blockchain — only
  `payload_sha256` hashes and Fabric metadata live in `blockchain_records`.
- `blockchain_records.fabric_msp_id` / `merkle_batches.fabric_msp_id` (migration 010) record which Fabric
  organization signed each anchored record (PlatformMSP / VerificationMSP / AuditorMSP).
