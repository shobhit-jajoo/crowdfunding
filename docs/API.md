# FundTrace — API Reference

Base URL (dev): `http://localhost:4000/api`. JSON in/out. Auth via `Authorization: Bearer <token>`.
Amounts are in **whole rupees** at the API boundary (stored as paise internally).

## Conventions
- Errors: `{ "error": "message" }`; validation errors add `{ "details": { field: [msgs] } }`.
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
| POST | `/auth/register` | — | `{ full_name, email, password, role? }` — role ∈ {contributor, campaign_creator}. 201. |
| POST | `/auth/login` | — | `{ email, password }`. Generic 401 on failure. |
| POST | `/auth/refresh` | refresh cookie | Rotates the refresh token, returns a new `{ user, accessToken }`. 401 if expired/idle/revoked. |
| POST | `/auth/logout` | refresh cookie | Ends the session, clears the cookie. 204. |
| GET | `/auth/me` | Bearer | Current user. |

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

## Donations & payments (Razorpay sandbox, INR only)
| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/campaigns/:id/donations` | optional (guests allowed) | `{ amount (whole ₹, ≥1), message?, anonymous? }` → 201 `{ donation_id, key_id, order:{id,amount(paise),currency}, campaign }`. Campaign must be active/approved and before its deadline; creators cannot donate to their own campaign (403). 503 if payments are not configured; 502 if Razorpay fails. Rate-limited (20 / 10 min). |
| GET | `/campaigns/:id/donations` | — | Captured donations, newest first. `donor_name` is `null` for anonymous donations. |
| POST | `/donations/verify` | — (HMAC-authenticated) | Checkout callback `{ razorpay_order_id, razorpay_payment_id, razorpay_signature }`. Verifies `HMAC_SHA256(order_id\|payment_id, key_secret)` in constant time, then captures **exactly once** (row lock; replays are no-ops). A bad signature → 400 and changes nothing. |
| GET | `/donations/mine` | any signed-in user | Caller's captured/refunded donations. |
| GET | `/donations/:id/proof` | — | Integrity check: recomputes the donation's SHA-256 commitment from current DB data and compares it with the hash recorded at capture → `{ payload, recorded_hash, recomputed_hash, matches_record, chain:{status,tx_id,block_number} }`. |
| POST | `/payments/webhook` | — (HMAC-authenticated) | Razorpay webhook. `X-Razorpay-Signature` = HMAC over the **raw** body with the webhook secret; invalid → 400. Handles `payment.captured` (only if amount + currency match the order) and `payment.failed`. Idempotent with the checkout callback. Signed-but-ignored events return 200 so Razorpay stops retrying. |

**Donation proof.** On capture the backend stores SHA-256 of canonical JSON
`{ donationId, campaignId, amountPaise, currency, providerPaymentId, capturedAt }` in
`blockchain_records` (`record_type=donation_proof`, `commit_status=pending`). Anchoring it on Fabric
needs a donation-proof chaincode function — **pending (Phase 5)**. No donor identity goes into the proof.

## Blockchain (public — only non-sensitive hashes/metadata)
| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/campaigns/:id/chain` | — | The `blockchain_records` row: `record_type`, `commit_status`, `payload_sha256`, `fabric_tx_id`, `block_number`, … (or `null`). |
| GET | `/campaigns/:id/verify` | — | Live verification against Fabric. Returns `{ verified, expected_hash, onchain_hash, stored_hash, tx_id, block_number, message }`. `verified` is true ONLY when a live Fabric read matches both the stored and freshly-recomputed hashes. |
| POST | `/campaigns/:id/anchor/retry` | administrator | Re-attempt anchoring for an approved campaign whose commit is pending/failed. |

## On-chain commitment
On approval the backend computes `SHA-256` of a canonical JSON of immutable campaign fields
(`campaignId, title, category, goalAmountPaise, creatorId, deadline`) and submits
`RegisterCampaign(campaignId, payloadHash, metadata)` to the `fundtrace` chaincode. The transaction id
and block number are stored in `blockchain_records`. No PII, documents or keys are sent on-chain.
