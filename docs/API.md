# FundTrace — API Reference

Base URL (dev): `http://localhost:4000/api`. JSON in/out. Auth via `Authorization: Bearer <token>`.
Amounts are in **whole rupees** at the API boundary (stored as paise internally).

## Conventions
- Errors: `{ "error": "message" }`; validation errors add `{ "details": { field: [msgs] } }`; machine-readable
  conditions add `details.code`: `MFA_SETUP_REQUIRED`, `REAUTH_REQUIRED`, `ACCOUNT_LOCKED`, `CAPTCHA_REQUIRED`, `CAPTCHA_FAILED`.
- Malformed JSON → 400, body > 100 KB → 413, malformed ids → 400. API responses are `Cache-Control: no-store`.
- Security model and per-control status: [SECURITY.md](SECURITY.md).
- Roles: `contributor`, `campaign_creator`, `administrator`, `auditor`. Roles are enforced server-side.

## Health
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/healthz` | — | Liveness |
| GET | `/readyz` | — | Readiness (checks DB + Fabric status) |

## Auth & sessions
Login/register return a short-lived **access token** (`{ user, accessToken }`, JWT ~15 min) in the body
and set an **httpOnly refresh cookie** (`ft_refresh`, path `/api/auth`). Send the access token as
`Authorization: Bearer <token>`. When it expires, call `/auth/refresh` (the cookie is sent
automatically) to get a new one. Refresh tokens are **single-use (rotated)**, subject to a **30-min idle
timeout** and a **7-day hard cap**, and only **one session per user** is active at a time (a new login
invalidates the previous device).

| Method | Path | Auth | Body / Notes |
|---|---|---|---|
| POST | `/auth/register` | — | `{ full_name, email, password, role?, captcha_token }` — role ∈ {contributor, campaign_creator}. Password: ≥10 chars, ≤72 bytes, letter + digit, not common / email-derived. 201. 5/h per IP. |
| POST | `/auth/login` | — | `{ email, password, captcha_token }` → `{ user, accessToken }`, **or** `{ mfa_required: true, mfa_token }` (5-min, no session yet). Generic 401; 429 `ACCOUNT_LOCKED` after 5 failures (exponential). 10/15 min per IP. |
| POST | `/auth/google` | — | `{ id_token, role? }`: Firebase ID token from Google sign-in, verified server-side (RS256 against Google's keys, iss/aud = our Firebase project, provider = google.com, verified email). New identity + unused email → new contributor/creator account (201). Known identity → login (200). Email already registered with a password → **409 `ACCOUNT_EXISTS`** (no auto-merge; link from settings). MFA still applies (`mfa_required`). |
| POST | `/auth/google/link` | Bearer + **step-up** | `{ id_token }`: link a Google identity (one identity ↔ one account). |
| POST | `/auth/google/unlink` | Bearer + **step-up** | Requires a password to be set first (no lock-out). |
| POST | `/auth/login/mfa` | — | `{ mfa_token, code }` or `{ mfa_token, recovery_code }` → session. Codes can't be replayed; recovery codes are single-use. Failures count toward lockout. |
| POST | `/auth/refresh` | refresh cookie | Rotates the refresh token, returns a new `{ user, accessToken }`. 401 if expired/idle/revoked. Cross-site requests → 403. |
| POST | `/auth/logout` | refresh cookie | Ends the session (the access token stops working immediately), clears the cookie. 204. |
| GET | `/auth/me` | Bearer | Current user (incl. `mfa_enabled`, `email_verified`, `passkey_count`). |
| POST | `/auth/reauth` | Bearer | Step-up: `{ password \| google_id_token, code? \| recovery_code? }` → valid 5 min for this session. A Google token must be for the linked identity and from a sign-in in the last 5 min. |
| POST | `/auth/password` | Bearer + **step-up** | `{ new_password }` → **revokes every session**, returns a fresh one for this device. |
| POST | `/auth/email` | Bearer + **step-up** | `{ new_email }` → signs out other devices; the new address is unverified and a confirmation link is sent to it. |
| POST | `/auth/email/verify` | — | `{ token }` from the emailed link (`/verify-email#token=…`; the fragment never reaches a server). Single-use, 24 h, bound to the address it was sent to. 400 if invalid/used/expired. 10/h per IP. |
| POST | `/auth/email/resend` | Bearer | Send a new link (older links stop working). 429 within 60 s of the last one. |
| POST | `/auth/mfa/setup` | Bearer | → `{ secret, otpauth_uri }` (pending until confirmed). |
| POST | `/auth/mfa/enable` | Bearer | `{ code }` → `{ recovery_codes: [10] }` (shown once; only hashes stored). |
| POST | `/auth/mfa/disable` | Bearer + **step-up** | Not allowed for administrator/auditor (MFA mandatory). |
| POST | `/auth/mfa/recovery-codes` | Bearer + **step-up** | New set of 10 codes (old ones invalidated). |
| POST | `/auth/passkeys/login/options` | — | Username-less passkey sign-in: → `{ challenge_id, options }` (server-stored challenge, single-use, 5 min). |
| POST | `/auth/passkeys/login/verify` | — | `{ challenge_id, response }` (from `navigator.credentials.get`) → session. User verification is required, so this counts as MFA (also for admin/auditor). Checks origin, RP ID, signature, user handle and the signature counter (a backwards counter = suspected clone → audit + alert, refused). |
| GET | `/auth/passkeys` | Bearer | `{ passkeys: [{ id, name, created_at, last_used_at, synced, backed_up }] }` (no key material). |
| POST | `/auth/passkeys/register/options` | Bearer + **step-up** | → `{ challenge_id, options }`. Max 10 passkeys; existing ones excluded. |
| POST | `/auth/passkeys/register/verify` | Bearer + **step-up** | `{ challenge_id, response, name? }` → 201 `{ passkey }`. Attestation `none`; resident key + user verification required. |
| DELETE | `/auth/passkeys/:id` | Bearer + **step-up** | Remove one of your passkeys. 204; 404 if not yours. |
| POST | `/auth/passkeys/reauth/options`, `/auth/passkeys/reauth/verify` | Bearer | Step-up with one of your own passkeys (same 5-minute window as `/auth/reauth`). |
| GET | `/auth/me/export` | Bearer | Download your personal data as JSON (profile, sessions, donations, campaigns, uploaded document metadata, your audit activity). No secrets. |
| POST | `/auth/me/delete` | Bearer + **step-up** | `{ confirm: 'DELETE' }` → 204. Anonymises the account (email, name, password, Google link, MFA, sessions erased; donations made anonymous, messages cleared; drafts withdrawn). Refused for staff and for creators with a pending/live campaign. |

**Access tokens are bound to their session**: logout, single-session enforcement and password change
revoke access immediately. JWTs pin `HS256`, issuer, audience and token type. **Administrator and
auditor accounts must enable MFA** before any privileged endpoint works (`403 MFA_SETUP_REQUIRED`).

## Campaigns
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/campaigns` | optional | Public list (active/approved/completed). Query: `category`, `q`, `limit`, `offset`. |
| GET | `/campaigns/mine` | campaign_creator | Caller's own campaigns (any status). |
| GET | `/campaigns/pending` | administrator | Review queue (pending_approval). |
| POST | `/campaigns` | campaign_creator | Create. `{ title, summary, description, category, goal_amount, deadline }` → 201. |
| GET | `/campaigns/:id` | optional | Public if active/approved/completed; else owner/admin/auditor only. |
| PATCH | `/campaigns/:id` | campaign_creator (owner) | Edit while draft/rejected. |
| POST | `/campaigns/:id/submit` | campaign_creator (owner) | draft/rejected → pending_approval. |
| POST | `/campaigns/:id/approve` | administrator | pending → active; **anchors a commitment on Fabric** (best-effort). |
| POST | `/campaigns/:id/reject` | administrator | `{ reason }`; pending → rejected. |

### Campaign photos (`/campaigns/:id/images`)
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/campaigns/:id/images` | optional | Public for public campaigns; drafts only for owner/admin/auditor. Each image: `{ id, alt_text, position, width, height, sha256, url, srcset: {400,800,1600} }`. |
| POST | `/campaigns/:id/images` | campaign_creator (owner), draft/rejected only | `multipart/form-data`: `image` (JPEG/PNG/WebP/AVIF, ≤8 MB, ≥300 px) + `alt_text?` (≤200). Re-encoded to WebP (EXIF/GPS stripped). Max 6; duplicates → 409. 60/h. |
| PATCH | `/campaigns/:id/images` | owner, draft/rejected only | `{ order?: [all image ids], captions?: { id: text } }`. The first image is the cover. |
| DELETE | `/campaigns/:id/images/:imageId` | owner (draft/rejected) or administrator (moderation, audited) | 204. |

Image URLs are `MEDIA_PUBLIC_BASE_URL/campaigns/<id>/<hash>-<w>.webp`: in dev `/media/…` served by the
backend, in production a CDN (e.g. Cloudflare R2 + custom domain). Content-addressed → immutable caching.

### Supporting documents (`/campaigns/:id/documents`): encrypted evidence
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/campaigns/:id/documents` | optional | Public campaigns: `{ id, label, doc_type, mime_type, size_bytes, sha256, chain }` (no file names). Owner/admin/auditor also see `original_name` and drafts. |
| POST | `/campaigns/:id/documents` | campaign_creator (owner), draft/rejected | multipart: `file` (PDF/JPEG/PNG by magic bytes, ≤10 MB) + `label` (3–120) + `doc_type` ∈ medical, invoice, estimate, registration, photo_evidence, report, other. Stored **byte-exact, AES-256-GCM encrypted** (per-file key, wrapped by the master key). Max 10; duplicates → 409. Hash anchored on Fabric in the background. |
| GET | `/campaigns/:id/documents/:docId/download` | owner, administrator, auditor | Decrypts and **re-verifies SHA-256** before serving (tampered → 500 + alert). Sent as an attachment, sandbox CSP, `X-Content-SHA256`. Audited. Others → 404. |
| DELETE | `/campaigns/:id/documents/:docId` | owner, draft/rejected | The on-chain hash record remains (history is not erased). |

## Verification (public)
| Method | Path | Notes |
|---|---|---|
| GET | `/verify/sha256/:hash` | Is this exact file recorded as evidence for a public campaign? → `{ found, matches[{ label, campaign, chain, verified_on_chain }], ledger_checked }`. The Verify page computes the hash **in the browser**, so the file is never uploaded. |
| POST | `/verify/receipt` | `{ receipt, signature }` → `{ signature_valid, record_matches, valid, message }`. |
| GET | `/keys` | Public Ed25519 key set (`kid`, JWK + PEM) for **offline** receipt verification. |

## Donations & payments (Razorpay sandbox, INR only)
| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/campaigns/:id/donations` | optional (guests allowed) | `{ amount (whole ₹, ≥1), message?, anonymous? }` → 201 `{ donation_id, key_id, order:{id,amount(paise),currency}, campaign }`. Campaign must be active/approved and before its deadline; creators cannot donate to their own campaign (403). Max ₹5,00,000 per donation; 10 attempts/hour per donor (429); ≥ ₹1,00,000 flagged for review. Optional **`Idempotency-Key`** header (8–100 chars): a retry returns the same order (`Idempotent-Replayed: true`), the same key with a different body → 422. 503 if payments are not configured (placeholder keys count as not configured); 502 if Razorpay fails. Rate-limited (20 / 10 min). |
| GET | `/campaigns/:id/donations` | — | Captured donations, newest first. `donor_name` is `null` for anonymous donations. |
| POST | `/donations/verify` | — (HMAC-authenticated) | Checkout callback `{ razorpay_order_id, razorpay_payment_id, razorpay_signature }`. Verifies `HMAC_SHA256(order_id\|payment_id, key_secret)` in constant time, then captures **exactly once** (row lock; replays are no-ops). A bad signature → 400 and changes nothing. |
| GET | `/donations/mine` | any signed-in user | Caller's captured/refunded donations. |
| GET | `/donations/:id/receipt` | donor or staff | Ed25519-signed receipt `{ receipt, signature:{alg,kid,signature} }`. Also returned by `/donations/verify` at capture (so guests get one). No donor PII. Signature = Ed25519 over canonical JSON (sorted keys, no whitespace). |
| GET | `/donations/:id/merkle-proof` | — | Inclusion proof against the batch root: `{ leaf_hash, leaf_index, proof[{side,hash}], root, proof_valid, onchain_root, verified_on_chain, batch }`. Scheme: leaf = SHA-256(0x00‖leaf), node = SHA-256(0x01‖left‖right), odd node promoted. 404 until batched. |
| GET | `/donations/:id/proof` | — | Integrity check: recomputes the donation's SHA-256 commitment from current DB data and compares it with the hash recorded at capture **and**, when anchored, a live Fabric read → `{ payload, recorded_hash, recomputed_hash, matches_record, onchain_hash, verified_on_chain, message, chain:{status,tx_id,block_number,committed_at} }`. |
| POST | `/admin/payments/sync` | administrator | Ask Razorpay now about pending donations (see "Payment sync"). |
| POST | `/donations/anchor/retry` | administrator | Retry Fabric anchoring of pending/failed donation proofs → `{ attempted, committed, failed }`. |
| POST | `/payments/webhook` | — (HMAC-authenticated) | Razorpay webhook. `X-Razorpay-Signature` = HMAC over the **raw** body with the webhook secret; invalid → 400. Requires `X-Razorpay-Event-Id`; each event is processed **once** (replays → `{ duplicate: true }`). Handles `payment.captured` (only if amount + currency match the order) and `payment.failed`. Idempotent with the checkout callback. Signed-but-ignored events return 200 so Razorpay stops retrying. In dev it is reached only through the webhook gateway (`npm run webhook:tunnel`). |

**Donation proof.** On capture the backend stores SHA-256 of canonical JSON
`{ donationId, campaignId, amountPaise, currency, providerPaymentId, capturedAt }` in
`blockchain_records` and, in the same transaction as the capture, an append-only hash-chained
`ledger_entries` row. The proof is then anchored on Fabric in the background via chaincode
`RegisterDonationProof` (immutable, idempotent); if Fabric is down it stays `pending` for
`/donations/anchor/retry`. No donor identity goes into the proof.

**Payment sync (works without webhooks).** Every 3 minutes (in-process) and in `npm run maintenance`,
donations still `created` after 2 minutes are checked against Razorpay (`GET /v1/orders/:id/payments`):
a captured payment of the exact amount is recorded through the same exactly-once capture path; an
authorized-only payment is first captured at Razorpay; all-failed orders become `failed` after 30 min.
The checkout callback also captures authorized-only payments at Razorpay. Webhooks stay supported as a
faster signal when a public URL exists.

## Milestones (`/campaigns/:id/milestones`)
Amounts in whole rupees. Reviewers-only model: administrators review; there is no donor voting.

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/` | optional | `{ milestones[], goal_amount, planned_amount, fully_planned }`. Each milestone: `seq, title, description, target_amount, status, submission_count, evidence_note, review_comment, evidence[]` (same shape as documents), `chain { submission, decision, transfer }` (`status, tx_id, block_number, signed_by_org, payload_sha256`), `release` (`amount, method, status, …`; `reference` and who acted are staff-only). Drafts → 404 unless owner/staff. |
| POST | `/` | creator (owner) | `{ title, description?, target_amount }`. Draft/rejected campaigns only; max 10; targets ≤ goal. |
| PATCH / DELETE | `/:mid` | creator (owner) | Draft/rejected only. Delete re-numbers the rest. |
| POST | `/:mid/evidence` | creator (owner) | multipart `file` + `label` + `doc_type`. Campaign live, milestone planned/changes requested, ≤ 5 files. Encrypted like other documents; **permanent** (cannot be deleted). |
| POST | `/:mid/submit` | creator (owner) | `{ note }` (10–2000 chars). In order (earlier milestones approved), ≥ 1 evidence file. Anchors `RegisterMilestoneSubmission` (PlatformMSP). |
| POST | `/:mid/review` | administrator | `{ decision: 'approved'\|'rejected', comment? }` (comment required to reject). Anchors `RecordMilestoneDecision` (VerificationMSP). |
| POST | `/:mid/release` | administrator + **step-up** | `{ amount, method: bank_transfer\|upi\|payout_api, reference }` (6–64 `[A-Za-z0-9-]`). Maker step: milestone approved, ≤ target, total ≤ raised, one live release per milestone. → 201 `{ release }` |

A campaign with milestones can only be submitted for review when their targets add up to the goal.

## Explorer (`/explorer`): public, 120 requests / 15 min per client
| Method | Path | Notes |
|---|---|---|
| GET | `/summary` | `{ channel, chaincode, height, current_block_hash, head_hash_matches, organizations[], endorsement_policy, access_policy }`. `head_hash_matches`: the backend's recomputed hash of the top block equals the peer's. |
| GET | `/blocks?before=&limit=` | Newest first (limit ≤ 25): `{ height, blocks[{ number, hash, previous_hash, data_hash, data_hash_valid, links_to_previous, tx_count, functions[], timestamp }], next_before }`. |
| GET | `/blocks/:n` | One block with `transactions[{ tx_id, type, timestamp, submitter_msp, endorsed_by[], validation, valid, chaincode, function, fundtrace }]`; `fundtrace` links to a public campaign record only. |
| GET | `/tx/:txId` | 64-hex tx id → `{ block, transaction }`; 404 if not on the ledger. |
| GET | `/campaigns/:id/timeline` | Every ledger record of a public campaign (`GetCampaignTimeline`), oldest first. |

503 when this server is not connected to Fabric; 502 (no detail) if the peers fail.

## Oversight (`/admin`): administrator + auditor, MFA required, read-only
| Method | Path | Notes |
|---|---|---|
| GET | `/admin/audit` | Audit trail, newest first. Query `limit` (≤500), `action` prefix (e.g. `auth.`). |
| GET | `/admin/audit/verify` | Recompute the audit hash chain → `{ ok, entries, head }` or `{ ok:false, brokenAtSeq }`. |
| GET | `/admin/reconcile` | Ledger vs captured donations vs campaign totals, payouts (ledger `funds_released` vs confirmed releases, never more released than raised) + both hash chains → `{ ok, mismatches[], release_mismatches[], ledger_chain, audit_chain }`. Failures raise alerts. |
| GET | `/admin/donations/flagged` | Donations with fraud/risk flags for manual review. |
| POST | `/admin/merkle/batch` | (admin) Batch all unbatched captured donation proofs into a Merkle tree and anchor the root (also every 15 min + maintenance). |
| POST | `/admin/merkle/anchor/retry`, `/admin/documents/anchor/retry` | (admin) Retry Fabric anchoring of pending/failed roots or document hashes. |
| GET | `/admin/audit/anchors` | Audit-log head anchors, checked independently: `{ ok, ledger_checked, chain_intact, db_head, ledger_latest, rollback_detected, stream_reset_detected, unexplained_streams[], anchors[{ seq, head_hash, tx_id, block_number, signed_by_org, db_match, on_chain_match }] }`. Query `limit` (≤100). `ok` is false if the chain is broken, an anchored hash no longer matches, the ledger is ahead of the DB (rollback), or the ledger holds an unexplained earlier audit stream (wholesale rewrite). |
| GET | `/admin/milestones/queue` | Submitted milestones awaiting review (live campaigns). |
| GET | `/admin/releases/pending` | Payouts recorded and awaiting a second administrator (includes `reference`, `requested_by`). |
| POST | `/admin/releases/:rid/confirm` | (administrator + step-up, **not** the requester) Checker step. One transaction: release confirmed, milestone `released`, negative `funds_released` ledger entry, `RecordFundTransfer` (PlatformMSP); when every milestone is released the campaign becomes `completed` + `RecordCampaignCompletion`. |
| POST | `/admin/releases/:rid/cancel` | (administrator + step-up) Withdraw a release that is still awaiting confirmation. |
| POST | `/admin/donations/:did/refund` | (administrator + step-up) `{ reason }` (5–500). Full refund through Razorpay to the original payment method (idempotency key = donation id). One transaction: donation `refunded`, campaign total reduced, negative `donation_refunded` ledger entry. 409 if already refunded, not captured, or the money is already paid out / awaiting payout. → `{ refund: { id, status, amount, refund_id, provider_status, refunded_at } }` |
| GET | `/admin/analytics` | Charts: query `days` (7–365, default 30) → `{ days, timezone, totals { raised, donations, donors, released, refunded, refunds }, daily[{ date, amount, donations }], by_category[{ category, amount, donations }], campaigns_by_status[{ status, count }] }`. Rupees; sums and counts only; days in IST, zero-filled. |
| GET | `/admin/chain/status` | `{ enabled, healthy, can_write, height, orgs[{ org, mspId, ok, latencyMs }], backlog { records[], merkle_batches_pending, audit_anchors_pending, total }, message }`. |
| POST | `/admin/chain/retry` | (administrator) Run one sync-worker pass now → `{ attempted, committed, failed, stoppedEarly }` or `{ skipped }`. |
| POST | `/admin/audit/anchor` | (admin or auditor) Anchor the current audit-log head now, signed by **AuditorMSP** (also hourly + `npm run maintenance`). Refuses to anchor a chain that does not verify. → `{ anchored, reason?, anchor }` |

## Blockchain (public — only non-sensitive hashes/metadata)
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/campaigns/:id/analytics` | optional | Funding-history chart data, same visibility as the campaign: `{ goal, timezone, points[{ date, donations, raised, released }] }` (cumulative rupees, one point per IST day from creation, ≤366 days; refunds excluded; no donor data). 120/15 min. |
| GET | `/campaigns/:id/chain` | — | The `blockchain_records` row: `record_type`, `commit_status`, `payload_sha256`, `fabric_tx_id`, `block_number`, `signed_by_org` (the Fabric organization that signed it, e.g. `VerificationMSP`), … (or `null`). |
| GET | `/campaigns/:id/verify` | — (120 / 15 min per client) | Live verification against Fabric. Returns `{ verified, expected_hash, onchain_hash, stored_hash, tx_id, block_number, message }`. `verified` is true ONLY when a live Fabric read matches both the stored and freshly-recomputed hashes. |
| POST | `/campaigns/:id/anchor/retry` | administrator | Re-attempt anchoring for an approved campaign whose commit is pending/failed. |

## On-chain commitment
On approval the backend computes `SHA-256` of a canonical JSON of immutable campaign fields
(`campaignId, title, category, goalAmountPaise, creatorId, deadline`) and submits
`RegisterCampaign(campaignId, payloadHash, metadata)` to the `fundtrace` chaincode on channel `fundtrace`,
**signed as the Campaign Verification organization (VerificationMSP)**. The chaincode accepts this
transaction from no other org, and it needs endorsements from 2 of the 3 organizations. The transaction id, block number and
signing org are stored in `blockchain_records`. No PII, documents or keys are sent on-chain.

Who signs what (enforced by the chaincode, see [ARCHITECTURE.md](ARCHITECTURE.md)):

| Fact | Chaincode function | Signed by |
|---|---|---|
| Campaign approval commitment | `RegisterCampaign` | VerificationMSP |
| Donation proof / evidence-document hash / Merkle batch root | `RegisterDonationProof` / `RegisterDocumentHash` / `RegisterMerkleRoot` | PlatformMSP |
| Audit-log head | `AnchorAuditHead` | AuditorMSP |
| Milestone submission #n (evidence hashes) | `RegisterMilestoneSubmission` | PlatformMSP |
| Milestone decision (chained to the submission hash) | `RecordMilestoneDecision` | VerificationMSP |
| Payout reference (amount + hash; requires an on-chain approval) | `RecordFundTransfer` | PlatformMSP |
| Campaign completion | `RecordCampaignCompletion` | PlatformMSP |
