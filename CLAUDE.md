# CLAUDE.md — FundTrace Development Guide & Project Memory

> **Read this file and `README.md` at the start of every session before making changes.**
> Update both at the end of every significant session. Never document features that do not actually exist —
> mark anything unbuilt as **pending**.

---

## 1. Project Overview

**FundTrace** is a blockchain-based **transparent crowdfunding** web platform (academic project).
It lets individuals/organizations raise funds (medical, education, social causes, startups, environment,
community) using **conventional INR payments** (UPI/cards/net-banking via a sandbox) while using
**blockchain technology for transparency, accountability, tamper-evident records and independent
verification** — **not** for cryptocurrency payments.

The project deliberately integrates three courses:
- **Internet & Web Programming** — React, Node/Express, REST, auth, DB, payments, responsive UI.
- **Introduction to Bitcoin/Blockchain** — permissioned ledger, blocks, hashing, prev-hash linking,
  Merkle trees/proofs, consensus/endorsement, smart contracts (chaincode), multiple orgs/nodes.
- **Cryptography & Networking** — SHA-256, public/private keys, digital signatures, AES-256-GCM,
  integrity verification, TLS/HTTPS, secure APIs, access control.

---

## 2. Technology Stack (decided)

| Layer | Choice | Notes |
|---|---|---|
| Frontend | React + Vite + Tailwind CSS + lucide-react + Recharts | SPA |
| Backend | Node.js 20 + Express | REST API |
| Database | PostgreSQL 18 | operational data |
| Blockchain | **Hyperledger Fabric 2.5 LTS** (3 orgs) | real permissioned network, runs in WSL2 Docker |
| Chaincode | **Node.js chaincode** (fabric-contract-api) | deployed as **Chaincode-as-a-Service (CCaaS)** |
| Crypto | Node `crypto` (SHA-256, AES-256-GCM, ECDSA/Ed25519 sigs), custom Merkle | |
| Payments | Razorpay sandbox (server-side verify + signed webhooks) | INR only, no crypto |

### Key architectural decision — Blockchain layer
The target environment is **Windows 11 + WSL2 (Ubuntu 24.04)**. Hyperledger Fabric runs only on Linux
via Docker. Decision (confirmed by project owner): **install Docker Engine inside WSL2 Ubuntu and run a
genuine Fabric network** — *not* a simulated/in-memory/DB-based "blockchain". Chaincode preference:
Node.js. All blockchain functionality must be real and independently verifiable.

Docker runtime: **Docker Engine (native, inside Ubuntu via systemd)** — chosen over Docker Desktop to
avoid the GUI/licensing dependency and keep setup fully scriptable.

### Key architectural decision — Chaincode deployment via CCaaS (important)
Installed Docker Engine is **29.10.1** (the only version in the Ubuntu 24.04 "noble" apt repo). Fabric
2.5's **peer-side built-in Docker chaincode builder is incompatible with Docker 29** — the peer's
`dockercontroller buildImage` fails with `write unix @->/run/docker.sock: write: broken pipe` (the
legacy classic image-build API the peer uses is gone in Docker 28/29, and noble has no older docker-ce
to downgrade to). Proven from `peer0.org1` logs.
**Resolution:** deploy all chaincode as **Chaincode-as-a-Service (CCaaS)**. The chaincode runs as its
own container that the peer reaches over gRPC; the image is built with the host's working buildkit
(`docker build`), never via the peer's broken `docker.sock` path. This is also the intended model for
FundTrace's Node.js chaincode. `fabric-samples` `./network.sh deployCCAAS` drives it.
Note: host **Go 1.22** (`apt golang-go`) is installed — needed only to *package* Go chaincode; the CCaaS
image build uses `golang:alpine` (Go 1.25) internally.

---

## 3. Environment (VERIFIED on this machine)

Host: Windows 11, WSL2 v2.5.9, default distro **Ubuntu 24.04.4 LTS** (user `system`, home `/home/system`),
16 cores, 7.6 GiB RAM, ~950 GB free, systemd running.

Installed & verified inside Ubuntu (2026-12-08):

| Tool | Version |
|---|---|
| Docker Engine | 29.10.1 (service active; `system` in `docker` group) |
| Docker Compose | v5.8.1 |
| Node.js (Linux) | v20.20.2 |
| npm | 10.8.2 |
| jq | 1.7 |
| git | 2.43.0 |
| PostgreSQL (Windows host) | 18.4 (`psql` on PATH) |

> Note: `node`/`npm` on the Windows side are separate; Fabric/chaincode tooling uses the **Linux** Node.

---

## 4. Repository Layout

- Git repo root: `c:\Users\jajoo\OneDrive\Dokumen\allfolders\crowdfunding` (branch `main`,
  remote `https://github.com/shobhit-jajoo/crowdfunding.git`, currently empty).
- Heavy Fabric runtime (images, binaries, crypto material) lives in **WSL** at `~/fundtrace`
  (`fabric-samples/`), **not** in the OneDrive repo (excluded via `.gitignore`).

Structure (✅ = created):
```
crowdfunding/
├─ CLAUDE.md  README.md  .gitignore                              ✅
├─ frontend/               # React 18 + Vite 6 + Tailwind v4      ✅ foundation
│  └─ src/{pages,components/{layout,ui},lib}                      ✅
├─ backend/                # Node 20 + Express (ESM)              ✅ skeleton
│  ├─ .env.example                                               ✅
│  └─ src/{config,db/migrations,routes,middleware,utils}          ✅
├─ fabric/                 # FundTrace 3-org network               ✅
│  ├─ network/{crypto-config,configtx,compose}.yaml               ✅ Phase 5
│  ├─ scripts/ft-{network-up,deploy-chaincode,export-identities,down}.sh, verify-all-live.sh  ✅
│  └─ scripts/01..05,down,deploy-fundtrace-ccaas.sh  (legacy test-network plumbing)
├─ chaincode/fundtrace/    # Node.js chaincode, lib/access.js = org authorization  ✅
└─ docs/                   # DATABASE.md + more                   ✅ (growing)
```

---

## 5. Architecture (target)

```
React (Vite) ──HTTPS/REST──> Node/Express backend
                               ├─ PostgreSQL (users, campaigns, donations, milestones, docs metadata)
                               ├─ Razorpay sandbox (payments: server verify + signed webhooks)
                               ├─ Crypto services (SHA-256, AES-256-GCM, signatures, Merkle)
                               └─ Fabric Gateway SDK ──> Hyperledger Fabric network (WSL/Docker)
                                                           ├─ Org: Platform Administrator
                                                           ├─ Org: Campaign Verification
                                                           └─ Org: Independent Auditor
```
Rules: PostgreSQL holds operational data; Fabric holds verifiable proofs (hashes + minimal metadata);
**no** private documents/PII/bank details/keys on-chain; off-chain↔on-chain linked by hashes; real
payment/banking workflow for fund movement (never falsely automated by chain).

---

## 6. Database / API / Chaincode / Explorer

- **Database design** — ✅ DONE. 8 tables + 8 enums, see [docs/DATABASE.md](docs/DATABASE.md) and
  `backend/src/db/migrations/001_init.sql`. Money as BIGINT paise; UUID PKs; parameterized access via
  `backend/src/db/pool.js`. Migration runner: `npm run db:migrate`.
- **REST API** — see [docs/API.md](docs/API.md). Live: health, `/auth/*` (incl. MFA + step-up),
  full `/campaigns/*` (incl. `/:id/images`, `/:id/donations`, `/:id/documents`, `/:id/milestones/*`, chain/verify),
  `/donations/*`, `/payments/webhook`, `/verify/*`, `/explorer/*` (public), `/admin/*` (audit, anchors, reconcile,
  flagged, milestone queue, releases, chain status/retry, analytics), `/auth/passkeys/*`, `/auth/email/*`, `/campaigns/:id/analytics`.
- **Security model:** [docs/SECURITY.md](docs/SECURITY.md) — every checklist control with status
  (✅ implemented+tested / 🗓️ planned phase / ☁️ deployment). Keep it truthful when things change.
- **Chaincode (IMPLEMENTED, v1.2.0, live upgrade to sequence 2 on 2026-12-09):** `chaincode/fundtrace` (Node.js). Writes are **role-bound**
  (`lib/access.js`, default-deny, checked in `beforeTransaction` on every endorsing peer):
  `RegisterCampaign` → VerificationMSP; `RegisterDonationProof`, `RegisterDocumentHash`,
  `RegisterMerkleRoot`, `RegisterMilestoneSubmission`, `RecordFundTransfer`, `RecordCampaignCompletion` → PlatformMSP;
  `RecordMilestoneDecision` → VerificationMSP; `AnchorAuditHead` → AuditorMSP. Ordering is enforced on chain
  (no decision without submission, no transfer without approval, one approval/transfer per milestone,
  completion needs a registered campaign). Reads (any member): `Read*`, `GetCampaignTimeline`,
  `CampaignExists`, `GetCampaignDonationProofs`, `FindDocumentsByHash`, `ReadAuditAnchor`,
  `GetLatestAuditAnchor`, `GetAuditStreams`, `GetAllCommitments`, `GetAccessPolicy`, `WhoAmI`.
  Every record stores `submitterMsp`. Endorsement policy `OutOf(2, Platform, Verification, Auditor)`.
  Deployed as **CCaaS** via `fabric/scripts/ft-deploy-chaincode.sh`. Design: `docs/ARCHITECTURE.md`.
- **Milestone approval model:** **reviewers only** (owner's decision 2026-12-09) — an administrator reviews;
  `milestone_votes` table is unused. Donor voting is NOT built.
- **Explorer** — ✅ `/api/explorer/*` + `frontend/src/pages/Explorer.jsx` (backend recomputes block hashes).

---

## 7. Development Phases & Status

| Phase | Description | Status |
|---|---|---|
| 0 | Environment: WSL2, Docker, Node, Fabric prereqs | ✅ installed & verified |
| — | Fabric download + verify multi-org **test network** | ✅ verified (see below) |
| — | Full E2E: deploy chaincode + transaction + query | ✅ verified via CCaaS (see below) |
| 1 | Project structure, UI foundation, DB design | ✅ done & verified |
| 2 | Auth, user management, campaign management + **real Fabric integration** | ✅ done & verified |
| 3 | **Session management** (refresh tokens, idle logout, single session) + Payment sandbox | ✅ done & tested (live checkout needs sandbox keys) |
| 3.5 | **Security hardening** (MFA, lockout, Turnstile, step-up, audit chain, ledger, reconcile, fraud, CSP/HSTS, CI) + **campaign photos/CDN** + donation-proof chaincode | ✅ done & tested (77 tests) |
| 4 | Crypto services + document verification (encrypted evidence, Verify page, Ed25519 receipts, Merkle batching) | ✅ done & tested (live Fabric) |
| 5 | **Custom** Fabric network (3 orgs) + chaincode + **production security audit** | ✅ done & verified (fresh network, live suites) |
| 6 | Backend ↔ blockchain integration (sync worker, retry/backoff, chain status) | ✅ done & verified live (incl. outage recovery) |
| 7 | Milestones (reviewers-only), maker-checker releases, explorer, oversight UI | ✅ done & verified live (frontend build-verified only) |
| 8 | Security review, refunds, privacy rights, coverage, docs | ✅ done & tested (UI build-verified only) |

**Owner directives (cross-cutting):** must be **production-grade**; Phase 5 includes a real security
audit (SQL injection, authz, secrets, headers, rate limiting); **Google OAuth** sign-up planned — the
auth/session layer is built to accommodate an external identity provider later.

### Completed
- Workspace inspected; tooling audited.
- Blockchain approach decided (real Fabric on WSL2) and confirmed with owner.
- Docker Engine + Node 20 + jq + build tools installed & verified in Ubuntu.
- Git initialized (`main`), `.gitignore` added, first commit **pushed to GitHub**.
- Fabric 2.5.10 + CA 1.5.13 downloaded to WSL `~/fundtrace/fabric-samples` (images + binaries + samples).
- **Multi-org test network verified** (2026-12-08): `./network.sh up createChannel -ca -c mychannel`
  brought up `orderer.example.com`, `peer0.org1`, `peer0.org2`, `ca_orderer`, `ca_org1`, `ca_org2`;
  both Org1 and Org2 peers confirmed joined to `mychannel`. Then torn down to free RAM.
- **Full end-to-end verified** (2026-12-08) via **CCaaS** with the `asset-transfer-basic`
  `chaincode-external` sample: deployed `basic` chaincode (image built with host buildkit; chaincode
  containers `peer0org1_basic_ccaas` + `peer0org2_basic_ccaas` running), `InitLedger` invoke →
  `status:200`, `GetAllAssets` returned the 6 seeded assets, `CreateAsset fundtrace1` invoke →
  `status:200`, `ReadAsset fundtrace1` read back
  `{"ID":"fundtrace1","color":"blue","size":10,"owner":"FundTrace","appraisedValue":500}`.
  This proves deploy → write → commit → read across two endorsing orgs. Setup scripts preserved in
  the WSL home (`~/e2e-ccaas.sh`) and project scratchpad; **now formalized + re-verified** under
  `fabric/scripts/` (stages 03→04→05 produced the same `ReadAsset fundtrace1` result from the repo scripts).

**Phase 1 (2026-12-08):**
- Backend skeleton (Express, ESM): config validation (zod), pg pool with parameterized `query()`/
  `withTransaction()`, helmet/cors/rate-limit, error + 404 handlers, health/ready routes. Boots clean;
  `GET /api/healthz` → ok, `GET /api/readyz` → `database:true` against live DB.
- Database: `fundtrace` DB created on local Postgres 18; migration `001_init.sql` applied — 8 tables + 8
  enums verified present. Docs in `docs/DATABASE.md`.
- Frontend foundation (React 18 + Vite 6 + Tailwind v4): design tokens, Space Grotesk/IBM Plex type,
  routing, header/footer layout, UI primitives, landing page + Campaigns/Explorer/Verify/Auth/404 pages
  (honest empty states, no fake data). `npm run build` passes (1592 modules).

**Phase 2 (2026-12-08):**
- Auth: bcrypt + JWT, zod validation, RBAC (requireAuth/requireRole/optionalAuth), self-register limited
  to contributor/campaign_creator. Frontend auth context + guards + role-aware UI.
- Campaigns: full lifecycle (draft→pending→active|rejected), create/edit/submit/approve/reject,
  parameterized SQL, rupees↔paise. Frontend list/detail/form/dashboard/admin-queue.
- **Real Fabric integration:** custom Node chaincode (`chaincode/fundtrace`) deployed via CCaaS; backend
  gateway client (`src/fabric/`); on approval the backend anchors a SHA-256 commitment on-chain and
  stores tx id + block in `blockchain_records`; `/verify` re-reads Fabric and recomputes the hash from
  current DB data, so DB tampering makes verification fail (tamper-evident). Downtime tolerant: approval
  is committed to the DB first; if Fabric is unreachable the chain record is left pending/failed for
  retry — the approval is never lost. A verified badge is shown ONLY after a live verification succeeds.
- Verified: 27 automated tests (auth + campaigns + blockchain-failure path) all pass; live tests proved
  real chaincode deploy + invoke/query, and the backend client submitting a real tx (block 7) and
  reading it back; tamper-evidence demonstrated (verify flips to false after a DB change).

### Fabric runtime & Windows↔WSL networking (important for running the app)
The Fabric network runs in WSL (Docker); the Express backend runs on Windows and must reach BOTH
PostgreSQL (Windows, localhost:5432) and the Fabric peer (WSL, localhost:7051). Two gotchas were found:
1. **WSL idle-shutdown** stops the Fabric containers when the VM goes idle. Keep a WSL session open
   (e.g. a terminal running `wsl -d Ubuntu`) while using on-chain features. Containers use
   `restart: unless-stopped`, so they come back with their ledgers when WSL starts again.
2. **Windows→WSL localhost works while the VM is awake** (verified 2026-12-09: Windows reached
   127.0.0.1:7051/8051/9051 and the Windows backend ran the live suites). The earlier "not forwarded"
   observation was the idle shutdown. Mirrored networking is NOT needed (and would expose ports to the
   LAN if they weren't bound to 127.0.0.1). With `FABRIC_ENABLED=false` the app runs fully on Windows and
   anchoring is deferred.

**Phase 3 — session management (2026-12-08, done & tested):**
- DB-backed sessions (`sessions` table, migration `002`). Access token 15 min (JWT); refresh token is an
  opaque value in an httpOnly `ft_refresh` cookie, stored only as a SHA-256 hash, **rotated on each use**
  (single-use → replay rejected). **30-min idle timeout**, **7-day hard cap**, **single active session**
  per user (new login drops the old one). Endpoints: `/auth/refresh`, `/auth/logout`.
- Frontend: access token in memory (not localStorage), silent refresh on load + on 401, 30-min idle
  auto-logout. Verified: 32 automated tests pass (incl. 5 session tests) + live cookie-jar smoke test
  (rotate, logout, post-logout refresh = 401).
- Designed to accommodate Google OAuth later (sessions are independent of the login method).

**Phase 3 — payments (2026-12-08, done & tested; live checkout awaits sandbox keys):**
- Razorpay sandbox, INR only, no SDK (Node `crypto` + REST, 10 s timeout). Flow: `POST
  /campaigns/:id/donations` creates the order server-side (amount set by the server) + a `created`
  donation row → Razorpay Checkout → `POST /donations/verify` checks `HMAC(order|payment, key_secret)`
  (constant-time) → capture. `POST /payments/webhook` checks HMAC over the **raw body** (captured via
  `express.json({verify})`) and is the authoritative backstop.
- Capture is transactional + idempotent (`SELECT … FOR UPDATE`, unique `provider_order_id` via
  migration `003`, unique `provider_payment_id`) — callback + webhook + retries count once. Webhook
  captures only if amount + currency match the order. A forged callback changes nothing (does NOT
  mark the donation failed). Provider errors → 502 (details logged, not echoed).
- On capture a `donation_proof` SHA-256 commitment is stored in `blockchain_records` as **pending**;
  Fabric anchoring of donation proofs needs new chaincode — **pending (Phase 5)**.
  `GET /donations/:id/proof` recomputes the hash from current DB data (tamper-evident off-chain).
- Guards: campaign must be active/approved and before deadline; creators can't donate to their own
  campaign; guests may donate; rate limits on create/verify. Malformed UUIDs now → 400 (pg `22P02`).
- Frontend: `DonatePanel` (presets/custom, message, anonymous, lazy-loads checkout.js, success shown
  only after server verification), `DonationList` (anonymity respected, per-donation integrity
  check), "My donations" on the dashboard.
- Tests: **43/43 pass** (11 payment tests against a local fake Razorpay Orders API in
  `tests/setup-payments.js` — `RAZORPAY_API_BASE` points the app at it). Not yet run: a real sandbox
  checkout (needs the owner's `rzp_test_` keys + a tunnel for webhooks).

**Phase 3.5 — security hardening + photos (2026-12-08, done & tested — 77/77 + live Fabric 7/7):**
- Owner directive: treat it as a money-handling, high-value target; defence in depth; everything
  role-based. Status of each control lives in `docs/SECURITY.md` (do not duplicate here).
- Migrations 004 (webhook_events), 005 (lockout/MFA columns, reauth, **hash-chained append-only
  audit_log + ledger_entries via Postgres triggers**, idempotency_keys, risk_flags), 006 (campaign_images).
- Auth: TOTP MFA (own RFC 6238 impl, AES-GCM sealed secrets, replay guard, recovery codes; mandatory
  for admin/auditor), exponential lockout, Turnstile (fail-closed), step-up re-auth, access tokens
  bound to live sessions, JWT alg/iss/aud/typ pinned, SameSite=Strict + Origin check.
- Money: ledger row in the capture txn, Idempotency-Key, fraud cap/velocity/flags, reconciliation
  (`/admin/reconcile`, `npm run maintenance`), webhook event dedup, audit + alerts (`ALERT_WEBHOOK_URL`).
- Webhooks: `npm run webhook:tunnel` = Cloudflare quick tunnel → `scripts/webhook-gateway.js` (only
  POST /api/payments/webhook, HMAC-checked at the edge) → backend. cloudflared installed at
  `C:\Program Files (x86)\cloudflared\`. Gateway→backend verified live; the public quick-tunnel URL was
  refused by Cloudflare (HTTP 429) from this network on 2026-12-08 — use a named tunnel for stability.
- Photos: sharp pipeline (allow-list, bomb limit, re-encode WebP 400/800/1600, EXIF/GPS stripped),
  storage drivers `local` (dev `/media`) / `s3` (R2/S3 behind CDN; required in prod).
- Production config **fails closed** (JWT secret, Secure cookies, MFA key, real Turnstile key, no
  localhost CORS, s3 media + https CDN). Seed refuses to run in prod; demo passwords now `*-Demo-2026`.
- CI: `.github/workflows/ci.yml` (tests on Postgres 18, npm audit high+, gitleaks, CodeQL).
- Gotchas learned: test setup must NOT use top-level await (sibling ESM imports load config first —
  use dynamic `await import('./helpers.js')` after async setup); tests isolate from dev `.env`
  (TURNSTILE blanked) and bypass append-only TRUNCATE via `session_replication_role=replica` (superuser
  only — the prod app role must not be superuser).
- Dev `.env` holds placeholder Razorpay keys (`rzp_test_PLACEHOLDER_REPLACE_ME` → treated as not
  configured), a generated webhook secret, a generated MFA key and Cloudflare's always-pass Turnstile
  TEST pair (frontend `.env.local` has the site key).

**Google sign-in + payment sync (2026-12-08):**
- Google sign-in via **Firebase Auth** (project `crowdfunding-bd237`): frontend popup → Firebase ID
  token → `POST /auth/google`, verified in `utils/googleIdToken.js` with `jose` against Google's
  securetoken JWKS (no firebase-admin). Firebase session discarded (in-memory persistence + signOut).
  Migration 007: `password_hash` nullable, `google_sub` unique, `email_verified_at`. Policy: never
  auto-merge into an existing email (409 ACCOUNT_EXISTS → link from Security page after step-up);
  Google-only users step up with a fresh Google sign-in. Tests: `google.test.js` (local JWKS).
  Owner must enable the **Google provider** in Firebase console (Authentication → Sign-in method);
  `localhost` is an authorised domain by default.
- Real Razorpay **test keys** are in `backend/.env` (verified: sandbox order created). Owner has no
  domain → **no tunnel/webhook for now**; confirmation = checkout callback + **payment sync job**
  (`syncPendingPayments`, every 3 min in-process + maintenance + `POST /admin/payments/sync`).

**Phase 4 — cryptography & verification (2026-12-08, done & tested):**
- Evidence documents: envelope encryption (`utils/docCrypto.js`), private store (`media/privateStorage.js`,
  local dir `backend/private_storage` gitignored, never served), migration 008. Hash anchored on chain.
- Public verification: `GET /api/verify/sha256/:hash`; Verify page hashes files in-browser (WebCrypto).
- Ed25519 receipts (`utils/signing.js`, `RECEIPT_SIGNING_KEY` in .env, `GET /api/keys`, `POST /api/verify/receipt`).
- Merkle batches (`utils/merkle.js` + identical browser verifier `frontend/src/lib/merkle.js`; cross-checked
  on 210 proofs), migration 009 (merkle_leaves append-only), every 15 min + maintenance + admin endpoint.
- Chaincode now also: `RegisterDocumentHash`, `ReadDocumentHash`, `FindDocumentsByHash`, `RegisterMerkleRoot`,
  `ReadMerkleRoot`. Live suites: `backend/tests/live/{merkle,document-hash,donation-proof,fabric-client}-live.mjs`.
- **Run every live chain test in ONE WSL session** (idle-shutdown kills containers between sessions; Git Bash
  also rewrites /mnt paths, so set MSYS_NO_PATHCONV=1):
  `MSYS_NO_PATHCONV=1 wsl -d Ubuntu -- bash /mnt/c/.../crowdfunding/fabric/scripts/verify-all-live.sh` → 4 suites, 22 checks pass.

**Phase 5 — three-organization network + security audit (2026-12-09, done & verified):**
- Owner chose **Option B (role-bound orgs)** and declared all earlier data disposable. Design note:
  `docs/superpowers/specs/2026-12-09-phase5-three-org-network-design.md`; architecture: `docs/ARCHITECTURE.md`.
- Old Org1/Org2 `fabric-samples` network torn down. New repo-owned network (`fabric/network/*.yaml`):
  PlatformMSP / VerificationMSP / AuditorMSP peers (7051/8051/9051) + 1 Raft orderer (7050/7053), channel
  `fundtrace`, LevelDB, cryptogen (NodeOUs), no CAs, ports bound to 127.0.0.1, no docker.sock, memory caps.
  Measured ~270 MiB total. Runtime/crypto in WSL `~/fundtrace/network` (mode 700).
- One chaincode server per org (CCaaS, `{{.peername}}` template), non-root/read-only/cap-drop ALL,
  deps pinned (fabric-contract-api 2.5.8 + package-lock).
- Backend: one gateway per org (`src/fabric/gateway.js`), `fabricService.TX_ORG` routes each write to its
  owning org; identities in `backend/.fabric/<platform|verification|auditor>/` (gitignored; admin keys
  never exported). Config: `FABRIC_IDENTITY_DIR`, `FABRIC_{PLATFORM,VERIFICATION,AUDITOR}_PEER`
  (old `FABRIC_MSP_ID/PEER_ENDPOINT/*_PATH` removed). API exposes `signed_by_org`.
- Migration 010: `fabric_msp_id` columns + `audit_anchors` (immutable). Audit-log head anchoring by the
  Auditor org (`services/auditAnchor.service.js`; hourly `AUDIT_ANCHOR_INTERVAL_MINUTES`, maintenance,
  `GET/POST /api/admin/audit/anchor(s)`); chaincode rejects rollback/fork; verification detects a
  wholesale audit-log rewrite via unexplained earlier streams of the same scope (`AUDIT_ANCHOR_SCOPE`,
  `AUDIT_ANCHOR_RETIRED_STREAMS`).
- `npm run chain:reanchor` re-commits stored hashes after a ledger migration (dev data re-anchored and
  verified 2026-12-09).
- Security audit: `docs/SECURITY-AUDIT-PHASE5.md` — 10 findings fixed (incl. `TRUST_PROXY_HOPS` XFF
  spoofing fix, ledger-read rate limits, Razorpay id formats), 6 open production items (O1–O6).
- Verified: `npm test` 112/112; `verify-all-live.sh` from a fresh genesis → authz matrix 54/54 + 5 other
  Fabric suites pass; `npm run test:live:app` (Windows, API→Postgres→Fabric) passes.
- Next: Phase 6/7 — milestone voting on chain, fund-transfer references, explorer UI.

**Phone testing over the laptop hotspot (dev):** `npm run dev:lan` (frontend) serves HTTPS (self-signed, needed for
WebCrypto) on 0.0.0.0:5173 → phone opens https://192.168.137.1:5173. Backend `DEV_ALLOW_LAN=true` accepts
private-network :5173 origins (refused in production). Owner must add a firewall rule for 5173 (LocalSubnet)
and add 192.168.137.1 to Firebase authorized domains for Google sign-in on the phone.

**Phases 6 + 7 (2026-12-09, done & verified):**
- Migration 011: milestone review columns, `fund_releases` (maker-checker, frozen by trigger), `funds_released`
  ledger entries (negative, `release_id` in the hash payload), `blockchain_records.{release_id, anchor_args,
  attempts, next_attempt_at}`, `milestone_rejected` record type.
- Services: `milestone.service.js` (planning ≤ goal and = goal on submit, ordered submission with evidence,
  admin review), `release.service.js` (request → confirm by a different admin, both step-up; caps: ≤ target,
  ≤ raised; one transaction writes release + milestone + ledger + chain records; completion when all released),
  `chainSync.service.js` (retry worker every `CHAIN_SYNC_INTERVAL_MINUTES`, per-record backoff 2→60 min, keeps
  per-milestone order, `status()`), `explorer.service.js` (qscc blocks decoded, header/data hashes recomputed).
  Chain records use `clock_timestamp()` so records written in one transaction keep their order.
- Routes: `routes/milestone.routes.js`, `routes/explorer.routes.js`, admin additions. Evidence is permanent.
- Frontend: `components/{Milestones,MilestonePlanner,StepUp}.jsx`, `pages/{Explorer,Oversight}.jsx`, AdminQueue
  (milestones + payouts), Dashboard links. `npm run build` passes; **not yet clicked through in a browser**.
- Verified: `npm test` 117/117; WSL `run-all.sh`: authz matrix 54/54, milestone-flow 32/32 + 5 other suites;
  `npm run test:live:app` (milestone → payout → completion signed by the right orgs, explorer hash links, two
  peers stopped → approval queued → recovered by the worker, audit rewrite detection) all pass.
- Gotcha: Windows Python heredocs decode as cp1252 — use `python -X utf8` for edits containing non-ASCII.

**Phase 8 (2026-12-09, done & tested):**
- Review of Phases 6–8: `docs/SECURITY-AUDIT-PHASE8.md` (P8-1 payout-reference reuse → unique index; P8-2 evidence
  race → row lock; P8-3 reconcile refund count; P8-4 explorer 404 vs outage; P8-5 privacy; P8-6 refunds).
- Migration 012. `services/refund.service.js` (Razorpay refund, `X-Refund-Idempotency` = donation id, locks held
  across the ≤10 s provider call, payout guard), `services/privacy.service.js` (export; delete = anonymise, staff
  and creators with live campaigns refused). Routes: `POST /admin/donations/:did/refund`, `GET /auth/me/export`,
  `POST /auth/me/delete`. UI: Oversight "Refund a donation", Security page "Your data".
- `tests/explorer.test.js` decodes two REAL blocks (`tests/fixtures/block-*.bin`, captured from the network)
  and checks our hash recomputation offline. `npm run test:coverage` (Node 22 flags; CI keeps `npm test`).
- Verified: `npm test` 126/126 (87.0% lines); `npm audit` 0 vulns in backend/frontend/chaincode; app-live passes.

**After Phase 8 — passkeys, email verification, privacy notice, charts (2026-12-09, done & tested; UI build-verified only):**
- Migration 013: `webauthn_credentials`, `webauthn_challenges`, `email_tokens`.
- Passkeys: `services/passkey.service.js` (@simplewebauthn/server 14), routes `/auth/passkeys/*`; frontend
  `lib/passkey.js` (@simplewebauthn/browser), "Sign in with a passkey" on the login page, Passkeys card on Security,
  "Use a passkey" in the step-up dialog. UV required → counts as MFA + step-up. Config `WEBAUTHN_RP_ID/RP_NAME/ORIGINS`.
  **Passkeys don't work over the LAN-IP phone setup** (WebAuthn forbids IP RP IDs) — use localhost or a real domain.
- Email verification: `services/emailVerification.service.js`, `utils/mailer.js` (nodemailer). Dev without `SMTP_HOST`
  logs the link to the backend console. Free SMTP: Gmail App Password or Brevo. Creators must verify before submitting
  a campaign (`EMAIL_UNVERIFIED`). Seed + test helper mark demo users verified. Frontend `/verify-email` (token in
  #fragment), amber banner with resend, Email card on Security.
- Privacy & cookie notice: `frontend/src/pages/Privacy.jsx` at `/privacy` (footer link). Keep it in step with data flows.
  Cookie answer: one strictly-necessary `ft_refresh` cookie; no analytics cookies; access token in memory.
- Charts (Recharts, lazy-loaded chunk): `components/charts/{chartKit,FundingChart,PlatformCharts}.jsx`;
  `services/analytics.service.js`; `GET /campaigns/:id/analytics` (public per campaign visibility) and
  `GET /admin/analytics?days=` (admin/auditor). Series colour `#0a7ea4` (brand teal fails the chroma floor), validated.
  Dates returned as `::text` from SQL (pg DATE → local-midnight Date would shift a day in IST).
- Verified: `npm test` 137/137, 88.0% lines (new: `passkeys-email.test.js` with a software P-256 authenticator, `analytics.test.js`);
  `npm audit` 0; frontend build passes. Not yet: browser walk-through, real SMTP send, a real device passkey.

### Pending
- **Owner action (not done yet, by choice):** enrol MFA for the admin/auditor demo accounts and reseed
  (`npm run db:seed`). Then, with the network up and `FABRIC_ENABLED=true`, run `npm run chain:reanchor`
  if any new records were left pending.
- ~~Live sandbox checkout in a browser~~ — owner verified the Razorpay checkout flow works on localhost (2026-12-09).
- Webhooks once there is a public domain (named Cloudflare tunnel or real deployment).
- Argon2id (bcrypt kept). Email-change notification to the old address. Real SMTP credentials (owner: Gmail App Password or Brevo).
- Creator KYC before payouts, cooling-off for bank details, payout-API integration, Razorpay settlement
  reconciliation, named grievance officer in the privacy notice, external pen test (post-Phase 8).
- A real sandbox refund has not been run (needs a real captured test payment; flow is tested against the fake API).
- Donor voting on milestones (not built; reviewers-only by owner's choice).
- Frontend security/photo/milestone/explorer/oversight UI is build-verified only (not yet exercised in a
  real browser session) — do a browser walk-through with the owner (needs MFA-enrolled admin accounts).

### Known limitations / open items
- On-chain features require the WSL Fabric network up + reachable (see networking note above). With
  `FABRIC_ENABLED=false` (default dev) everything else works and anchoring is deferred.
- Single-machine demo: one backend holds all three org client keys (documented in ARCHITECTURE.md and
  the Phase 5 audit, items O1–O6). Stale Org1 files remain in `backend/.fabric/` root (`tlsca.crt`,
  `user-*.pem`, gitignored, unused) — safe for the owner to delete.
- `backend/.env` and `backend/.fabric/` hold local dev secrets/crypto (gitignored). Regenerate for prod.
- OneDrive hosts the repo — `node_modules`/Fabric artifacts are gitignored and kept out of OneDrive
  (Fabric runtime lives in WSL `~/fundtrace`).

---

## 8. Important Commands

**WSL / environment**
```bash
# open Ubuntu shell
wsl -d Ubuntu
# run a command in Ubuntu from Windows bash
wsl -d Ubuntu -- bash -lc 'docker ps'
# docker daemon status
wsl -d Ubuntu -- bash -lc 'systemctl is-active docker'
```

**Fabric — FundTrace three-org network (in WSL, from <repo>/fabric/scripts)** — VERIFIED 2026-12-09
```bash
bash ft-network-up.sh [--fresh]       # orderer + 3 org peers, channel `fundtrace` (--fresh wipes the ledger)
bash ft-deploy-chaincode.sh           # CCaaS deploy/upgrade, 2-of-3 policy, WhoAmI smoke test per org
bash ft-export-identities.sh          # client identities -> backend/.fabric/<org>/ (gitignored)
bash verify-all-live.sh [--keep]      # fresh network + all Fabric live suites (one WSL session)
bash ft-down.sh                       # remove containers, ledgers, crypto
# Windows side:
cd backend && npm run test:live:app   # API -> Postgres -> Fabric end to end
FABRIC_ENABLED=true npm run chain:reanchor   # re-commit stored hashes onto a new ledger
```

**App (Windows side) — VERIFIED**
```bash
# Postgres (one-time): create DB, then migrate
psql -U postgres -h localhost -c "CREATE DATABASE fundtrace;"
cd backend  && npm install && cp .env.example .env   # then edit .env
npm run db:migrate          # applies backend/src/db/migrations/*.sql
npm run dev                 # API on http://localhost:4000  (GET /api/healthz)

cd ../frontend && npm install && npm run dev          # UI on http://localhost:5173 (proxies /api -> :4000)
```
Local dev note: Postgres 18 uses trust auth on localhost, so `.env` uses
`DATABASE_URL=postgresql://postgres@localhost:5432/fundtrace`.

---

## 9. Environment Setup (reproduce from scratch)

1. Windows 11 with WSL2 + Ubuntu 24.04 (`wsl --install -d Ubuntu`).
2. Inside Ubuntu, install Docker Engine (apt repo), Node 20 (NodeSource), `jq`, `build-essential`;
   enable Docker via systemd; add user to `docker` group. (See `fabric/` scripts once added; the
   bootstrap script used is preserved in project history.)
3. Download Fabric: `./install-fabric.sh --fabric-version 2.5.10 --ca-version 1.5.13 docker samples binary`.
4. PostgreSQL 18 on Windows host (already present).
5. Copy `backend/.env.example` → `backend/.env` and fill secrets (PENDING).

---

## 10. Security Rules (enforced)
- Never commit `.env`, keys, secrets, crypto material (gitignored).
- Validate all input server-side; parameterized SQL only.
- Verify payments server-side + signed webhooks; prevent duplicate processing.
- No PII/secrets on-chain — only hashes + minimal metadata.
- Clearly label real vs demo/mock functionality in UI and docs.
