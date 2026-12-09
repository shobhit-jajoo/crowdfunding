# FundTrace — Hyperledger Fabric Network

These scripts build, run and verify FundTrace's **own three-organization network** (Phase 5). They are
tested on **Windows 11 + WSL2 (Ubuntu 24.04)**. The design and the authority model are in
[../docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md).

> Run everything **inside WSL2 Ubuntu** as your normal (docker-group) user. Generated crypto material,
> the channel block and the ledgers live in WSL at `~/fundtrace/network` (mode 700), **never** in this repo.

## Topology

| Component | Container | Host port (127.0.0.1 only) |
|---|---|---|
| Orderer (Raft, OrdererMSP) | `orderer.fundtrace.net` | 7050, admin 7053 |
| Platform Administrator peer (PlatformMSP) | `peer0.platform.fundtrace.net` | 7051 |
| Campaign Verification peer (VerificationMSP) | `peer0.verification.fundtrace.net` | 8051 |
| Independent Auditor peer (AuditorMSP) | `peer0.auditor.fundtrace.net` | 9051 |
| Chaincode servers (one per org) | `peer0<org>_fundtrace_ccaas` | not published |

Channel `fundtrace`, chaincode `fundtrace` (Node.js), endorsement policy
`OutOf(2,'PlatformMSP.peer','VerificationMSP.peer','AuditorMSP.peer')`. Peers use LevelDB, and there
are no CAs (`cryptogen`), which keeps the network small: about 270 MiB measured.

## Config (in this repo)

| File | Purpose |
|---|---|
| `network/crypto-config.yaml` | Org identities (NodeOUs). One Admin and one User1 client per org |
| `network/configtx.yaml` | Channel profile, org policies, majority governance, anchor peers |
| `network/compose.yaml` | Orderer + 3 peers, memory caps, `no-new-privileges`, no `docker.sock` |

## Scripts

| Script | What it does |
|---|---|
| `scripts/ft-network-up.sh [--fresh]` | Generate crypto + genesis block (first run), start containers, orderer and peers join `fundtrace`. `--fresh` destroys the old ledger first. |
| `scripts/ft-deploy-chaincode.sh` | Package (CCaaS), install on 3 peers, build the image, start 3 chaincode servers, approve ×3 with the policy, commit, then a `WhoAmI` smoke test per org. Re-run to upgrade (sequence + 1). |
| `scripts/ft-export-identities.sh` | Copy each org's **client** cert/key + peer TLS CA to `backend/.fabric/<org>/` (gitignored). Admin keys stay in WSL. |
| `scripts/ft-down.sh` | Remove containers, ledgers and generated crypto. |
| `scripts/verify-all-live.sh [--keep]` | Fresh network → deploy → export → every Fabric live suite, in one WSL session. |

```bash
cd "/mnt/c/Users/jajoo/OneDrive/Dokumen/allfolders/crowdfunding/fabric/scripts"
bash ft-network-up.sh --fresh
bash ft-deploy-chaincode.sh
bash ft-export-identities.sh
```

Then set `FABRIC_ENABLED=true` in `backend/.env`. To move records that were anchored on an older ledger:
`cd backend && npm run chain:reanchor`. It re-commits the originally stored hashes, never recomputed ones.

**Keep WSL awake** while using on-chain features: WSL shuts its VM down when idle, which stops the
containers. They restart automatically (`restart: unless-stopped`) with their ledgers intact the next
time WSL starts. While WSL is up, Windows reaches the peers on `localhost:7051/8051/9051`.

## Verified (2026-12-09)
Built from a fresh genesis block with these scripts, then:
- `authz-matrix-live.mjs`: **54/54**. Every write accepted only from its owning org and rejected for the
  other two (nothing written). All orgs can read every record and see who signed it. The owning org's admin may write; a
  peer certificate and the non-member OrdererMSP are refused. Single-org endorsement → `ENDORSEMENT_POLICY_FAILURE`.
  Auditor peer stopped → writes continue; Auditor + Verification stopped → writes halt; writes resume after restart.
- `fabric-client`, `donation-proof`, `document-hash`, `merkle`, `audit-chain` live suites all pass.
- `app-live.mjs` (Windows: API → Postgres → Fabric) passes, including detection of a wholesale audit-log rewrite.

## Legacy (Phase 0–4 plumbing)
`01-install-prereqs.sh` and `02-download-fabric.sh` are still the way to install Docker/Node/Fabric.
`03-network-up.sh`, `04-deploy-sample-ccaas.sh`, `05-verify-e2e.sh`, `deploy-fundtrace-ccaas.sh` and
`down.sh` drive the old `fabric-samples` Org1/Org2 test network. That network has been retired, and these scripts are kept only for history.

### Why Chaincode-as-a-Service?
Docker Engine 29 (the only version in Ubuntu 24.04's apt repo) removed the legacy image-build API that
Fabric 2.5's peer-side builder uses (`dockercontroller buildImage … broken pipe`). So chaincode runs as
its own service that the peer dials over gRPC, and its image is built with the host's buildkit.
