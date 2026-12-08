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

## Auth
| Method | Path | Auth | Body / Notes |
|---|---|---|---|
| POST | `/auth/register` | — | `{ full_name, email, password, role? }` — role ∈ {contributor, campaign_creator}. Returns `{ user, token }` (201). |
| POST | `/auth/login` | — | `{ email, password }` → `{ user, token }`. Generic 401 on failure. |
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
