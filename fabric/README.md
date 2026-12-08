# FundTrace — Hyperledger Fabric Network

This folder holds the **reproducible scripts** that install, run and verify the Fabric blockchain layer.
They are tested and known-good on **Windows 11 + WSL2 (Ubuntu 24.04)**.

> Run everything **inside WSL2 Ubuntu**, as your normal user (a member of the `docker` group), except
> stage 1 which needs `root`. Fabric itself lives in the WSL Linux filesystem at `~/fundtrace`
> (**not** in this OneDrive repo — it is heavy and contains crypto material). These scripts drive it.

## Versions
- Hyperledger Fabric **2.5.10**, Fabric CA **1.5.13**
- Docker Engine **29.x**, Node.js **20**, Go **1.22** (host), `jq`

## Why Chaincode-as-a-Service (CCaaS)?
Docker Engine 29 (the only version in Ubuntu 24.04's apt repo) **removed the legacy image-build API**
that Fabric 2.5's peer-side chaincode builder relies on. Deploying with the normal `deployCC` fails:

```
[dockercontroller] buildImage -> Error building image: write unix @->/run/docker.sock: write: broken pipe
```

So we deploy chaincode as a **Chaincode-as-a-Service**: the chaincode runs in its own container that the
peer connects to over gRPC. The image is built with the host's working buildkit (`docker build`), never
via the peer's broken path. This is also the model FundTrace's own Node.js chaincode will use.

## Scripts (run in order)

| Script | Run as | What it does |
|---|---|---|
| `scripts/01-install-prereqs.sh` | root | Docker Engine, Node 20, Go, jq, build tools |
| `scripts/02-download-fabric.sh` | user | Fabric binaries + images + `fabric-samples` → `~/fundtrace` |
| `scripts/03-network-up.sh` | user | Orderer + Org1 + Org2 + 3 CAs, creates & joins `mychannel` |
| `scripts/04-deploy-sample-ccaas.sh` | user | Deploys the `basic` sample chaincode via CCaaS |
| `scripts/05-verify-e2e.sh` | user | InitLedger + CreateAsset (writes), GetAllAssets + ReadAsset (reads) |
| `scripts/down.sh` | user | Tears everything down (frees RAM) |

## Quick start (from WSL)

```bash
# the repo is on the Windows drive; reach it from WSL via /mnt/c
cd "/mnt/c/Users/jajoo/OneDrive/Dokumen/allfolders/crowdfunding/fabric/scripts"

sudo bash 01-install-prereqs.sh      # once (then open a new shell)
bash 02-download-fabric.sh           # once (~2 GB download)
bash 03-network-up.sh                # start network + channel
bash 04-deploy-sample-ccaas.sh       # deploy sample chaincode
bash 05-verify-e2e.sh                # prove deploy -> write -> read
bash down.sh                         # stop everything
```

> If a script shows `\r` / "bad interpreter" errors (edited on Windows), run it through
> `tr -d '\r' < script.sh | bash` or `sed -i 's/\r$//' script.sh` first.

## Verified result (2026-12-08)
`05-verify-e2e.sh` produced, across two endorsing organizations:
- `InitLedger` → `status:200`; `GetAllAssets` → the 6 seeded assets
- `CreateAsset fundtrace1` → `status:200`
- `ReadAsset fundtrace1` → `{"ID":"fundtrace1","color":"blue","size":10,"owner":"FundTrace","appraisedValue":500}`

## Coming in Phase 5
A **custom FundTrace network** with three named organizations — **Platform Administrator**,
**Campaign Verification**, **Independent Auditor** — and **Node.js chaincode** for campaigns, donations,
milestones and fund-transfer references, deployed via CCaaS. The sample chaincode here is only for
verifying the plumbing.
