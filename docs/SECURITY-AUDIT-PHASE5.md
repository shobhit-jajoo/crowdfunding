# FundTrace — Phase 5 Security Audit

**Date:** 2026-12-09  **Scope:** backend API (Express), database access layer, secrets handling, HTTP
security headers, rate limiting, and the new three-organization Hyperledger Fabric network + chaincode.
**Method:** code review of every route and query, a secrets scan of the working tree and full git history,
dependency audits, inspection of the running containers, and automated tests that reproduce each finding.
Each fixed finding has a regression test that fails before the fix and passes after it.

## Summary

| ID | Area | Severity | Finding | Status | Evidence |
|---|---|---|---|---|---|
| F1 | Rate limiting / logging | Medium | `trust proxy` was hard-coded to 1 hop. Any client that reaches Node directly (dev, LAN/hotspot mode, a misconfigured deployment) could set `X-Forwarded-For` to choose its own IP. That let it slip per-IP rate limits and lockout, and write false IPs into the audit log. | ✅ Fixed: `TRUST_PROXY_HOPS` (default 1 in production, 0 elsewhere) | `tests/phase5-audit.test.js` F1 (fails when `TRUST_PROXY_HOPS=1`) |
| F2 | Availability | Medium | Public endpoints that query the Fabric peers (`/campaigns/:id/verify`, `/donations/:id/proof`, `/donations/:id/merkle-proof`) had only the global limit (1000 per 15 min). Anonymous traffic could be amplified into load on the blockchain network. | ✅ Fixed: `ledgerReadLimiter`, 120 per 15 min per client | `routes/donation.routes.js`, `routes/campaign.routes.js` |
| F3 | Rate limiting | Low | `/auth/refresh` and `/auth/logout` had no route limit. Refresh tokens are 256-bit random, so they can't be brute-forced, but every call hits the DB. | ✅ Fixed: 120 per 15 min | `routes/auth.routes.js` |
| F4 | Input validation | Low | The checkout callback accepted any string as `razorpay_order_id` / `razorpay_payment_id`, and these later appear in provider URL paths. The HMAC check runs first, so this was not exploitable, but there was no second layer. | ✅ Fixed: strict `order_…` / `pay_…` / 64-hex formats | `tests/phase5-audit.test.js` F4 |
| F5 | Audit integrity | Medium | A database superuser could wipe `audit_log` and rebuild a self-consistent hash chain. Database-only verification cannot detect that. | ✅ Fixed: the Auditor org anchors the audit-log head on Fabric. The chaincode rejects rollback and fork, and verification fails if the ledger holds an unexplained earlier stream. | `tests/live/app-live.mjs` (attack reproduced, detected), `tests/live/audit-chain-live.mjs`, `tests/auditAnchor.test.js` |
| F6 | Blockchain authorization | High (pre-Phase-5) | On the old test network the chaincode never checked *who* submitted. Any member org could write any record, so "approved by Campaign Verification" was not enforceable. | ✅ Fixed: role-bound, default-deny authorization in chaincode, checked by every endorsing peer, plus a 2-of-3 endorsement policy | `tests/orgs.test.js` (offline matrix), `tests/live/authz-matrix-live.mjs` (54 live checks) |
| F7 | Container security | High (pre-Phase-5) | The test-network peers mounted `/var/run/docker.sock`, which is root-equivalent on the host. | ✅ Fixed: no peer mounts the socket. Chaincode runs as a separate service (CCaaS). | `docker inspect` (no socket mount on any container) |
| F8 | Network exposure | Medium (pre-Phase-5) | Test-network ports were published on `0.0.0.0`, so they were reachable from the LAN/hotspot (and more so with WSL mirrored networking). | ✅ Fixed: every Fabric port binds to `127.0.0.1` | `fabric/network/compose.yaml`; `docker port` → `127.0.0.1:7051` |
| F9 | Chaincode input validation | Low | Ids and metadata were unbounded, and metadata could be any JSON value. | ✅ Fixed: ids limited to `[A-Za-z0-9._:-]{1,128}`, metadata to a JSON object of at most 4 KB, hashes to 64-hex | `chaincode/fundtrace/lib/fundtraceContract.js` |
| F10 | Supply chain / runtime | Low | Chaincode dependencies used caret ranges with no lockfile, and the image ran as root. | ✅ Fixed: pinned `2.5.8` plus `package-lock.json` and `npm ci`; runs as `node`, with a read-only root filesystem, all capabilities dropped, `no-new-privileges` and a 160 MB memory cap | `chaincode/fundtrace/Dockerfile`, `ft-deploy-chaincode.sh` |

## Areas reviewed with no finding

- **SQL injection:** every query uses `$n` parameters. The only interpolations are fixed column lists,
  placeholder indexes and an allow-listed column map (`campaign.model.js#UPDATABLE`); none come from user input. The search
  term is a bound parameter capped at 140 characters. A `%` or `_` inside it acts as a LIKE wildcard,
  which only broadens the user's own search (informational).
- **Authorization (API):** every mutating route has `requireAuth` plus `requireRole`. Admin and auditor need
  MFA. Auditors are read-only apart from triggering an audit anchor, which adds evidence and changes no
  business data. Object-level checks are in place (covered by earlier test suites).
- **Secrets:** no keys, tokens or private keys appear in tracked files or anywhere in git history. The
  only matches are the documented placeholder `rzp_test_PLACEHOLDER_REPLACE_ME` and test-only keys
  labelled as such in `tests/setup.js`. `backend/.env` and `backend/.fabric/` (the three org client
  keys) are gitignored. Org **admin** keys are never exported out of WSL (`~/fundtrace/network`, mode 700).
- **Security headers:** API CSP `default-src 'none'`; SPA CSP allow-lists only Razorpay, Turnstile,
  Google and the media CDN; HSTS 1 year with preload; `frame-ancestors 'none'`; COOP
  `same-origin-allow-popups`; CORP `same-site`; `Permissions-Policy`; `Cache-Control: no-store` on the
  API; `x-powered-by` off.
- **Dependencies:** `npm audit --omit=dev` reports 0 vulnerabilities in the backend, the frontend and the chaincode.

## Open items (accepted for this environment, required before production)

| ID | Item | Why accepted now | Production plan |
|---|---|---|---|
| O1 | Peer ↔ chaincode-server gRPC is plaintext | It runs only on the private Docker network `fundtrace_net` and port 9999 is never published | CCaaS with TLS (`tls_required: true`, chaincode server key/cert, root CA in `connection.json`) |
| O2 | Peers don't require client TLS certificates (mutual TLS) | Clients are still authenticated by their signed proposals (MSP identity) | `CORE_PEER_TLS_CLIENTAUTHREQUIRED=true` plus client TLS certs for each gateway |
| O3 | One backend process holds all three org client keys, generated with `cryptogen` | One laptop. Each org's peer still independently enforces the policy and its endorsement | Fabric CA per org, each org running its own gateway service with keys in an HSM/KMS. The Verification and Auditor orgs' approvals would then come from their own staff and systems. |
| O4 | Single Raft orderer, so no crash-fault tolerance for ordering | 7.6 GB RAM budget | 3 or 5 Raft orderers spread across the organizations |
| O5 | `GetAllCommitments` iterates the whole world state | Not exposed through the API | Paginated queries when the Phase 7 explorer is built |
| O6 | No automated secret scanner run locally (gitleaks runs in CI) | A manual pattern scan of tree and history was clean | Keep gitleaks in CI; add a pre-commit hook |

## Result

There are 10 findings: 6 introduced or exposed by the network migration and 4 in the existing API. All 10 are fixed,
and each fix has an automated or live test. Offline suite: `cd backend && npm test`. Live suites:
`fabric/scripts/verify-all-live.sh` (WSL) and `npm run test:live:app` (Windows).
