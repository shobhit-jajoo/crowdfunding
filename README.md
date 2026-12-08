# FundTrace — Blockchain-Based Transparent Crowdfunding Platform

> **Project status: Phase 1 complete.** A real multi-org Hyperledger Fabric network is installed and
> verified (deploy → transaction → query), the PostgreSQL schema is designed and migrated, the Express
> API foundation runs, and the React UI foundation builds. Feature work (auth, campaigns, payments,
> chaincode) proceeds in later phases. This README tracks what actually exists — unbuilt parts are
> marked **(planned)**. See [CLAUDE.md](CLAUDE.md) for detailed progress.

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

- User management with roles: Contributor, Campaign Creator, Administrator, Auditor — *(planned)*
- Campaign create/edit, categories, images, documents, admin approval, progress tracking — *(planned)*
- Donations via payment sandbox with server-side verification + signed webhooks — *(planned)*
- Milestone submission, evidence upload, and approval/voting — *(planned)*
- On-chain proofs: campaign/approval/donation/milestone/fund-reference/completion — *(planned)*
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
# Blockchain (in WSL): start the multi-org network, channel + sample chaincode (see fabric/README.md)
cd fabric/scripts && bash 03-network-up.sh && bash 04-deploy-sample-ccaas.sh && bash 05-verify-e2e.sh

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

Secrets are provided via environment variables; never commit real `.env` files. A
`backend/.env.example` template will document required variables (DB URL, JWT secret, Razorpay sandbox
keys, Fabric connection settings). **(planned)**

## API Overview
Foundation live today: `GET /api` (service info), `GET /api/healthz` (liveness), `GET /api/readyz`
(readiness — checks the database and Fabric status). Feature routers for auth, campaigns, donations,
milestones, documents, the explorer and admin land in Phase 2+.

## Database Overview
PostgreSQL 18 schema (designed + migrated): `users`, `campaigns`, `documents`, `donations`,
`milestones`, `milestone_votes`, `blockchain_records`, `audit_log`. Money stored as paise (BIGINT),
UUID primary keys, parameterized access only. Full details in [docs/DATABASE.md](docs/DATABASE.md).

## Screenshots
_(Added as the UI is built.)_

## Testing
Meaningful tests for critical business logic (payment verification, crypto/integrity, chaincode).
**(planned)**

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
