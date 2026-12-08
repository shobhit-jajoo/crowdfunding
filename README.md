# FundTrace — Blockchain-Based Transparent Crowdfunding Platform

> **Project status: Phase 3 complete.** On top of Phase 1 (verified multi-org Fabric network + DB +
> API/UI foundations), the platform now has real authentication (bcrypt + JWT, 4 roles), full campaign
> management (create → submit → admin approve/reject), and **genuine blockchain integration**: approving
> a campaign anchors a SHA-256 commitment on Hyperledger Fabric via custom Node.js chaincode, and records
> can be independently verified (tamper-evident). Phase 3 added DB-backed sessions (rotating refresh
> tokens, idle logout, single session) and Razorpay sandbox donations (server-side signature checks,
> signed webhooks, exactly-once capture, per-donation SHA-256 proofs). 43 automated tests pass;
> on-chain register/verify was validated against the live network. Milestones/explorer come next. Unbuilt parts are marked
> **(planned)**. See [CLAUDE.md](CLAUDE.md) and [docs/API.md](docs/API.md).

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
- Campaign create/edit, categories, admin approval, status tracking — ✅ (images/doc uploads planned)
- On-chain campaign commitment + independent verification (tamper-evident) — ✅
- Donations via payment sandbox with server-side verification + signed webhooks — ✅ (live checkout needs your sandbox keys)
- Secure sessions: rotating refresh tokens, 30-min idle logout, single active session — ✅
- Milestone submission, evidence upload, and approval/voting — *(planned)*
- Donation proofs (SHA-256, tamper-evident) — ✅ recorded off-chain; Fabric anchoring *(planned)*
- On-chain proofs: donation/milestone/fund-reference/completion — *(planned)*
- SHA-256 document hashing + AES-256-GCM encryption + integrity verification — *(planned)*
- Blockchain explorer (blocks, tx IDs, timestamps, hashes, prev-hash, verification) — *(planned)*
- Admin/Auditor dashboard + analytics (Recharts) — *(planned)*

---

## Technology Stack

**Frontend:** React, Vite, Tailwind CSS, lucide-react, Recharts
**Backend:** Node.js 20, Express, REST APIs
**Database:** PostgreSQL 18
**Blockchain:** Hyperledger Fabric 2.5 LTS (3 organizations), Node.js chaincode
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
# Blockchain (in WSL): start the multi-org network + deploy the FundTrace chaincode (see fabric/README.md)
cd fabric/scripts && bash 03-network-up.sh && bash deploy-fundtrace-ccaas.sh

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
`/payments/webhook`). Milestones, documents and the explorer land in later phases.

## Database Overview
PostgreSQL 18 schema (designed + migrated): `users`, `sessions`, `campaigns`, `documents`, `donations`,
`milestones`, `milestone_votes`, `blockchain_records`, `audit_log`. Money stored as paise (BIGINT),
UUID primary keys, parameterized access only. Full details in [docs/DATABASE.md](docs/DATABASE.md).

## Screenshots
_(Added as the UI is built.)_

## Testing
```bash
cd backend && npm test        # 43 tests: auth, sessions, campaigns, RBAC, payments, blockchain-failure path
```
Tests run against a dedicated `fundtrace_test` database (created + migrated separately), serially.
Live Fabric integration (register → read, verify, tamper-evidence) is exercised by scripts under
`backend/tests/live/` when the WSL network is up — these are intentionally excluded from `npm test`.

## Future Improvements
- CI/CD, container orchestration for the full stack.
- Additional endorsement policies and org onboarding.
- Production payment provider integration.

---

## Disclaimers (academic honesty)
- The Hyperledger Fabric network is a **real** permissioned blockchain, not a simulation.
- Payments use a **sandbox**; no real money moves.
- Fund release uses the conventional payment/banking workflow — it is **not** automatically controlled
  by the blockchain. The blockchain records approvals and references only.

## License
For academic use.
