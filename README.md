# FundTrace — Blockchain-Based Transparent Crowdfunding Platform

> **Project status: Phase 8 complete (security review, refunds, privacy rights, coverage). Phases 1–8 are built; see the pending list in CLAUDE.md.**
>
> - **Auth:** real authentication (bcrypt + JWT, 4 roles, MFA, lockout, step-up re-auth, session-bound tokens).
> - **Campaigns:** campaign management with **photos** (safe image pipeline, CDN-ready storage).
> - **Payments:** Razorpay sandbox donations with exactly-once capture, an append-only hash-chained
>   ledger and reconciliation.
> - **Blockchain:** a genuine Hyperledger Fabric network with **three organizations**: Platform Administrator,
>   Campaign Verification and Independent Auditor. Each organization holds **its own authority, enforced by
>   the chaincode**. Only Verification can record a campaign approval, only Platform can record donations,
>   documents and Merkle roots, and only the Auditor can anchor the audit log. Every write needs
>   endorsements from 2 of the 3 organizations.
>
> - **Milestones & payouts:** creators plan milestones, submit encrypted evidence, an administrator reviews
>   it, and each payout needs **two different administrators** (record + confirm, both re-authenticated).
>   Submission → decision → payout reference → completion are written to the ledger in that order, each by
>   the organization responsible, and the chaincode refuses steps out of order.
> - **Explorer:** real blocks read from the peers; the backend recomputes every block hash and checks each link.
> - **Resilience:** anything that could not reach the ledger is retried automatically (backoff), with an
>   admin/auditor oversight page showing each organization's peer health and the backlog.
>
> - **Phase 8:** security review of Phases 6–8 ([docs/SECURITY-AUDIT-PHASE8.md](docs/SECURITY-AUDIT-PHASE8.md), 6 findings fixed),
>   admin refunds through Razorpay, personal-data export and account deletion.
>
> - **After Phase 8:** passkey sign-in (WebAuthn, counts as two-step), email verification (free SMTP: Gmail App
>   Password or Brevo), a privacy & cookie notice (`/privacy`), and charts (campaign funding history; platform
>   activity for admins/auditors).
>
> 137 automated tests pass (88% line coverage), and live suites cover the real network (54-check authorization/endorsement
> matrix, 32-check milestone-flow suite, and an end-to-end suite that also stops two peers and proves
> recovery). The Phase 5 security audit is in [docs/SECURITY-AUDIT-PHASE5.md](docs/SECURITY-AUDIT-PHASE5.md).
> Unbuilt parts are marked **(planned)**. See [CLAUDE.md](CLAUDE.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md),
> [docs/API.md](docs/API.md) and **[docs/SECURITY.md](docs/SECURITY.md)** (control-by-control status).

FundTrace is a crowdfunding platform where people raise funds for real-world causes (medical,
education, social, startups, environment, community) using **ordinary INR payments** — while a
**permissioned blockchain** records tamper-evident, independently verifiable proofs of the important
events (campaign approval, donations, milestone approvals, fund-release references).

**It is not a cryptocurrency app.** No Bitcoin/ETH, no token payments. Blockchain is used purely for
**transparency, accountability and verifiability**.

---

## Problem Statement

Donors to online fundraisers rarely get trustworthy, independent evidence that (a) a campaign was
vetted, (b) their donation was actually recorded, and (c) funds were released only after real progress.
Centralized platforms can alter records silently. FundTrace addresses this by anchoring cryptographic
proofs of each critical event on a permissioned, multi-organization blockchain that anyone can verify.

## Proposed Solution

- Conventional, familiar payments (UPI/card/net-banking via a sandbox) — low friction for donors.
- Operational data in PostgreSQL; **cryptographic proofs (hashes + minimal metadata) on Hyperledger
  Fabric** across three organizations (Platform Admin, Campaign Verification, Independent Auditor).
- **Milestone-based funding**: creators split goals into milestones; approvals + evidence hashes are
  recorded on-chain; actual fund release uses the real payment/banking workflow (never falsely
  presented as chain-automated).
- A **blockchain explorer** and **document-integrity verifier** so donors/auditors can independently
  confirm records.

---

## Main Features (planned unless marked ✅)

- User management with roles: Contributor, Campaign Creator, Administrator, Auditor — ✅
- Campaign create/edit, categories, admin approval, status tracking — ✅
- Campaign photos: up to 6, re-encoded to WebP (GPS/EXIF stripped), responsive variants, CDN-ready (R2/S3) — ✅
- On-chain campaign commitment + independent verification (tamper-evident) — ✅
- Donations via payment sandbox with server-side verification + signed webhooks — ✅ (live checkout needs your sandbox keys)
- Secure sessions: rotating refresh tokens, 30-min idle logout, single active session — ✅
- Security hardening: TOTP MFA (mandatory for admins/auditors), lockout, bot check (Turnstile), step-up
  re-auth, hash-chained audit log, append-only ledger + reconciliation, fraud rules, idempotency keys,
  strict CSP/HSTS, CI security scans — ✅ (full matrix in [docs/SECURITY.md](docs/SECURITY.md))
- Milestone planning, evidence upload (encrypted), submission and administrator review — ✅ (reviewers-only model; donor voting is not implemented)
- Fund releases recorded with a payout reference, maker-checker (two different admins, step-up re-auth), capped by milestone target and money raised; negative entries in the hash-chained ledger + reconciliation — ✅
- Donation proofs (SHA-256) anchored on Fabric (`RegisterDonationProof`) + live verification — ✅
- On-chain proofs: milestone submission (Platform), decision (Verification), payout reference (Platform), campaign completion (Platform), with ordering enforced by the chaincode — ✅
- Evidence documents: SHA-256 + envelope AES-256-GCM encryption, hashes anchored on Fabric, public Verify page (in-browser hashing) — ✅
- Ed25519-signed donation receipts, verifiable offline — ✅
- Merkle batching of donation proofs with in-browser inclusion-proof checks — ✅
- Three-organization Fabric network with role-bound, chaincode-enforced authority + 2-of-3 endorsement — ✅
- Audit-log head anchored on Fabric by the Independent Auditor org (rollback/fork/rewrite detection) — ✅
- Blockchain explorer (blocks, tx IDs, timestamps, signing + endorsing orgs, recomputed hashes and prev-hash links, campaign timelines) — ✅
- Chain sync worker (retry with backoff) + oversight page (peer health, backlog, reconciliation, audit anchors, flagged donations) — ✅
- Analytics charts (Recharts) — *(planned)*
- Refunds to the original payment method (admin + step-up, ledger + reconcile aware) — ✅
- Personal-data export and account deletion (anonymisation) — ✅
- Creator KYC before payouts, payout-API integration — *(planned)*

---

## Technology Stack

**Frontend:** React, Vite, Tailwind CSS, lucide-react, Recharts
**Backend:** Node.js 20, Express, REST APIs
**Database:** PostgreSQL 18
**Blockchain:** Hyperledger Fabric 2.5 LTS (3 organizations: PlatformMSP, VerificationMSP, AuditorMSP; channel `fundtrace`), Node.js chaincode as a service
**Cryptography:** SHA-256, AES-256-GCM, digital signatures, Merkle trees/proofs (Node `crypto`)
**Payments:** Razorpay sandbox (INR only)

## Architecture Overview

```
React (Vite)
    │  HTTPS / REST
    ▼
Node.js + Express
    ├─ PostgreSQL        (users, campaigns, donations, milestones, document metadata)
    ├─ Payment sandbox   (server-side verification + signed webhooks)
    ├─ Crypto services   (SHA-256, AES-256-GCM, signatures, Merkle)
    └─ Fabric Gateway    ──► Hyperledger Fabric (permissioned, Docker in WSL2)
                               ├─ Platform Administrator Org
                               ├─ Campaign Verification Org
                               └─ Independent Auditor Org
```
Each organization signs only the facts it owns, and the chaincode rejects any other org (full
design in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)).
PostgreSQL stores operational data; Fabric stores verifiable proofs. No PII, documents, bank details
or keys are ever stored on-chain — only hashes and minimal metadata, linking off-chain records to
on-chain commitments.

---

## Prerequisites

- Windows 11 with **WSL2** and **Ubuntu 24.04** (Hyperledger Fabric runs in Linux via Docker).
- Inside Ubuntu: **Docker Engine** + Compose plugin, **Node.js 20**, `jq`, `build-essential`.
- **PostgreSQL 18** (on the Windows host or in WSL).
- Hyperledger Fabric 2.5 binaries + Docker images + `fabric-samples`.

### Installation (environment)

```bash
# 1. In Windows: ensure WSL2 + Ubuntu are installed
wsl --install -d Ubuntu

# 2. Inside Ubuntu, install Docker Engine, Node 20, jq, build tools
#    (Docker via official apt repo; Node via NodeSource; add your user to the 'docker' group;
#     enable docker with systemd). See CLAUDE.md §9 for the exact steps used.

# 3. Download Hyperledger Fabric (binaries + images + samples)
mkdir -p ~/fundtrace && cd ~/fundtrace
curl -sSLO https://raw.githubusercontent.com/hyperledger/fabric/main/scripts/install-fabric.sh
chmod +x install-fabric.sh
./install-fabric.sh --fabric-version 2.5.10 --ca-version 1.5.13 docker samples binary
```

### Running

```bash
# Blockchain (in WSL): the FundTrace three-org network + chaincode + backend identities (see fabric/README.md)
cd fabric/scripts && bash ft-network-up.sh --fresh && bash ft-deploy-chaincode.sh && bash ft-export-identities.sh
# then set FABRIC_ENABLED=true in backend/.env (keep a WSL window open so the network stays up)

# Database (Windows): create DB + apply schema
psql -U postgres -h localhost -c "CREATE DATABASE fundtrace;"
cd backend && cp .env.example .env    # edit values; then:
npm install && npm run db:migrate

# Backend API  -> http://localhost:4000   (GET /api/healthz)
npm run dev

# Frontend UI  -> http://localhost:5173   (proxies /api to the backend)
cd ../frontend && npm install && npm run dev
```

## Environment Configuration

Secrets are provided via environment variables; never commit real `.env` files.
`backend/.env.example` documents every variable (DB URL, JWT secret, session timings, Razorpay sandbox
keys, Fabric settings). Without Razorpay keys the donation endpoints return 503 and the rest of the app
works normally. For webhooks, point a Razorpay test-mode webhook (`payment.captured`, `payment.failed`)
at `https://<public-host>/api/payments/webhook` (a tunnel such as ngrok in dev).

## API Overview
Full reference in [docs/API.md](docs/API.md). Live today: health (`/healthz`, `/readyz`), auth
(`/auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/me`), campaigns (`/campaigns`
CRUD + `/submit`, `/approve`, `/reject`, plus `/:id/chain`, `/:id/verify`, `/:id/anchor/retry`), and
donations (`/campaigns/:id/donations`, `/donations/verify`, `/donations/mine`, `/donations/:id/proof`,
`/payments/webhook`), campaign photos (`/campaigns/:id/images`), MFA/step-up (`/auth/mfa/*`, `/auth/reauth`)
oversight (`/admin/audit`, `/admin/reconcile`, `/admin/chain/status`), documents (`/campaigns/:id/documents`,
`/verify/*`), milestones and payouts (`/campaigns/:id/milestones/*`, `/admin/releases/*`) and the public
ledger explorer (`/explorer/*`).

## Database Overview
PostgreSQL 18 schema (designed + migrated): `users`, `sessions`, `campaigns`, `campaign_images`, `documents`, `donations`, `ledger_entries`,
`webhook_events`, `idempotency_keys`, `merkle_leaves`, `merkle_batches`, `audit_anchors`,
`milestones`, `milestone_votes` (unused: reviewers-only model), `fund_releases`, `blockchain_records`, `audit_log`. Money stored as paise (BIGINT),
UUID primary keys, parameterized access only. Full details in [docs/DATABASE.md](docs/DATABASE.md).

## Screenshots
_(Added as the UI is built.)_

## Testing
```bash
cd backend && npm test        # 137 tests: auth, MFA, passkeys, email verification, sessions, campaigns, images, payments, ledger, security, org authorization, milestones/payouts, refunds, privacy, explorer, analytics
npm run test:coverage         # same suite with line/branch coverage (Node 22+)
```
Tests run against a dedicated `fundtrace_test` database (created + migrated separately), serially.
Live suites run against the real network and are kept out of `npm test`:
```bash
# WSL: fresh network -> deploy -> every Fabric suite (54-check authorization/endorsement matrix, audit anchors, …)
bash fabric/scripts/verify-all-live.sh
# Windows: API -> Postgres -> Fabric end to end (org-signed records, tamper evidence, milestone -> payout flow,
#          explorer hash checks, outage + automatic recovery, audit-log rewrite detection)
cd backend && npm run test:live:app
```

## Future Improvements
- CI/CD, container orchestration for the full stack.
- Production key custody: one Fabric CA per organization, each organization running its own gateway with HSM/KMS keys.
- Multi-node Raft ordering and TLS between peers and chaincode servers (see the Phase 5 audit's open items).
- Production payment provider integration.

---

## Disclaimers (academic honesty)
- The Hyperledger Fabric network is a **real** permissioned blockchain, not a simulation.
- Payments use a **sandbox**; no real money moves.
- Fund release uses the conventional payment/banking workflow — it is **not** automatically controlled
  by the blockchain. The blockchain records approvals and references only.

## License
For academic use.
