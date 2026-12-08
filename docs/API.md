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
