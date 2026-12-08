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

Planned structure (created incrementally):
```
crowdfunding/
├─ CLAUDE.md               # this file
├─ README.md
├─ .gitignore
├─ frontend/               # React + Vite + Tailwind            (PENDING)
├─ backend/                # Node + Express REST API            (PENDING)
│  └─ .env.example
├─ chaincode/              # Fabric Node.js chaincode (source)  (PENDING)
├─ fabric/                 # network scripts + connection profiles / automation (PENDING)
└─ docs/                   # diagrams, screenshots              (PENDING)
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

- **Database design** — PENDING (Phase 1).
- **REST API** — PENDING (Phase 2+).
- **Chaincode functions (planned):** campaign registration, approval records, donation-proof
  registration, milestone submission, milestone approval (voting), fund-transfer references,
  campaign completion. — PENDING (Phase 5).
- **Blockchain explorer / document verification UI** — PENDING (Phase 7 / Phase 4).

---

## 7. Development Phases & Status

| Phase | Description | Status |
|---|---|---|
| 0 | Environment: WSL2, Docker, Node, Fabric prereqs | ✅ installed & verified |
| — | Fabric download + verify multi-org **test network** | ✅ verified (see below) |
| — | Full E2E: deploy chaincode + transaction + query | ✅ verified via CCaaS (see below) |
| 1 | Project structure, UI foundation, DB design | ⬜ |
| 2 | Auth, user management, campaign management | ⬜ |
| 3 | Payment sandbox integration | ⬜ |
| 4 | Crypto services + document verification | ⬜ |
| 5 | **Custom** Fabric network (3 orgs) + chaincode | ⬜ |
| 6 | Backend ↔ blockchain integration | ⬜ |
| 7 | Milestone voting, explorer, audit | ⬜ |
| 8 | Testing, security review, docs | ⬜ |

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
  the WSL home (`~/e2e-ccaas.sh`) and project scratchpad; to be formalized under `fabric/` in Phase 5.

### Pending
- Everything in Phases 1–8 and the Fabric network verification.

### Known limitations / open items
- No application code yet.
- No commit pushed yet (will push meaningful milestones; remote auth not yet exercised).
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

**Fabric (in WSL, under ~/fundtrace/fabric-samples/test-network)** — VERIFIED
```bash
cd ~/fundtrace/fabric-samples/test-network
./network.sh up createChannel -ca -c mychannel          # orderer + Org1 + Org2 + CAs + channel
# deploy chaincode — MUST use CCaaS on this machine (Docker 29; legacy builder broken):
./network.sh deployCCAAS -ccn basic -ccp ../asset-transfer-basic/chaincode-external -c mychannel
./network.sh down                                        # teardown (free RAM)
```

**App (PENDING — scaffolding not created yet)**
```bash
# frontend:  cd frontend && npm install && npm run dev
# backend:   cd backend  && npm install && npm run dev
```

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
