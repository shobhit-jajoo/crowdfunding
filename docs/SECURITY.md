# FundTrace — Security Model & Hardening Status

FundTrace moves money, so it is treated as a high-value target: **defence in depth, no single control
trusted alone**. This document maps every item of the project's security checklist to its status.

**Legend:**
- ✅ **Implemented & tested**: the "Evidence" column names the code and the automated test that proves it.
- 🟡 **Partial**: what exists and what is missing are both stated.
- 🗓️ **Planned**: not built yet; the phase is given.
- ☁️ **Ops / deployment**: lives in infrastructure (CDN, WAF, KMS…), not in this repo's code, and is
  set up at deployment.

Nothing below is claimed without code behind it. Test counts refer to `cd backend && npm test`
(112 tests at the time of writing) plus the live Fabric scripts in `backend/tests/live/`.
The Phase 5 audit (findings, fixes, open items) is in [SECURITY-AUDIT-PHASE5.md](SECURITY-AUDIT-PHASE5.md).

---

## 1. Authentication & access

| Control | Status | Evidence / notes |
|---|---|---|
| Passwords hashed with bcrypt (cost 12), never stored in plain text | ✅ | `utils/password.js`; test *password is stored as a bcrypt hash* |
| Password policy: ≥10 chars, ≤72 bytes (bcrypt truncation), letter+digit, common-password list, not email-derived | ✅ | `validators/auth.validators.js`; test *weak, common, over-long…* |
| Argon2id | 🗓️ Phase 8 | bcrypt is an accepted choice. Argon2id would need a native module; migrate hashes on next login if adopted. |
| **MFA — TOTP authenticator apps** (RFC 6238; SMS deliberately not used) | ✅ | `utils/totp.js` (checked against RFC test vectors); secrets sealed with AES-256-GCM, bound to the user via AAD; replay guard on time-steps; 10 hashed one-time recovery codes. Tests *TOTP matches RFC 6238*, *MFA enrolment → login…* |
| MFA **mandatory** for administrator + auditor | ✅ | `requireRole` returns `MFA_SETUP_REQUIRED`; they cannot turn it off. Tests *privileged roles must have MFA…*, *privileged users cannot switch MFA off* |
| **Google sign-in** (Firebase Authentication) | ✅ | ID token verified server-side with Google's keys (`utils/googleIdToken.js`); provider + verified email required; MFA/lockout still apply; **no silent account merge** (pre-hijack defence), explicit link after step-up; never creates privileged roles; Firebase session discarded immediately (in-memory persistence). Tests: `google.test.js` (forged, wrong project, expired, `alg:none`, unverified email…) |
| **Passkeys (WebAuthn / FIDO2)** | ✅ | `services/passkey.service.js` (`@simplewebauthn/server`). Phishing-resistant (bound to the RP ID + exact origins). User verification **required**, so a passkey sign-in counts as MFA (also for admin/auditor) and as step-up. Server-stored, single-use, 5-min, purpose- and user-bound challenges; user-handle check; signature-counter regression → refused + `auth.passkey_clone_suspected` audit + alert; adding/removing needs step-up; max 10; attestation `none` (no device fingerprinting). Erased on account deletion. Tests: `passkeys-email.test.js` (software authenticator with real P-256 signatures: wrong origin, unknown credential, cloned counter, cross-user use). Not usable over a bare IP (WebAuthn rule). |
| Login rate limits: per-IP (10 / 15 min) + **per-account exponential lockout** (5 fails → 15, 30, 60 … min, cap 24 h); MFA failures count too | ✅ | `routes/auth.routes.js`, `models/user.model.js#recordFailedLogin`; test *repeated failures lock the account*; lockouts raise alerts |
| Bot protection (Cloudflare Turnstile) on register + login, **fail-closed** | ✅ | `middleware/human.js`; tests in `turnstile.test.js`; required in production by config |
| Re-authentication (step-up, 5 min) for high-risk actions: password change, email change, MFA disable, new recovery codes | ✅ | `requireRecentAuth`; test *high-risk changes need recent re-auth* |
| Step-up for fund releases | ✅ | Recording and confirming a payout both require `requireRecentAuth` (password + TOTP within 5 min). Bank details are never stored. Tests *fund release: step-up, caps, two different administrators…*, live `app-live.mjs` |
| Short-lived sessions: 15-min access JWT, 30-min idle, 7-day hard cap, single active session | ✅ | Phase 3 session tests |
| Access tokens **bound to a live session** (logout or revocation takes effect immediately) | ✅ | `middleware/auth.js#resolve`; test *access tokens die with their session* |
| JWT algorithm / issuer / audience / type pinned (no `alg` or token-type confusion) | ✅ | `utils/jwt.js`; test *an MFA challenge token cannot be used as an access token* |
| Cookies: HttpOnly, `SameSite=Strict`, `Secure` (enforced in prod), path-scoped | ✅ | `controllers/auth.controller.js` |
| Revoke all sessions on password change | ✅ | test *…password change revokes every session* |
| Least-privilege roles: contributor, creator, admin; **auditor is read-only** oversight | ✅ | `routes/admin.routes.js`; test *oversight routes: auditors read-only* |
| Two-person approval for fund releases (maker-checker) | ✅ | **Every** release, not only large ones: one admin records the payout reference, a different admin confirms (`release.service.js` + DB `CHECK (confirmed_by <> requested_by)`; decided releases are frozen by trigger). Same tests as above. |
| **Email verification** | ✅ | `services/emailVerification.service.js` + `utils/mailer.js` (SMTP via nodemailer; free Gmail App Password or Brevo). 256-bit random token, only its SHA-256 stored, single-use, 24 h, bound to the address, newest link only, 60 s resend gap; carried in the URL **#fragment** so it never reaches logs or Referer. Changing the email clears verification and re-sends. Creators must verify before a campaign goes to review (`EMAIL_UNVERIFIED`). Production refuses to start without SMTP. Tests in `passkeys-email.test.js`. 🗓️ A notification to the *old* address on email change is not sent yet. |

## 2. Transaction integrity

| Control | Status | Evidence / notes |
|---|---|---|
| All amounts decided server-side (order amount is the server's; client values never trusted) | ✅ | `services/donation.service.js`; webhook captures only if amount **and** currency match the order |
| DB transactions + row locking (`SELECT … FOR UPDATE`) for capture | ✅ | `models/donation.model.js#capture` |
| Idempotency: unique order/payment ids, webhook event-id dedup, **`Idempotency-Key`** on donation create | ✅ | migrations 003/004/005; tests *Idempotency-Key…*, *webhook event id is processed once* |
| **Immutable, append-only, hash-chained ledger** (Postgres triggers block UPDATE/DELETE/TRUNCATE) | ✅ | `ledger_entries` (migration 005), written in the capture transaction; test *capture writes exactly one append-only ledger entry…* |
| Regular reconciliation: ledger vs donations vs campaign totals, plus both hash chains | ✅ | `services/reconcile.service.js`, `GET /api/admin/reconcile`, `npm run maintenance` (schedule hourly); test catches a silent DB edit |
| Payment status sync with Razorpay (webhook-free confirmation; captures authorized-only payments) | ✅ | `syncPendingPayments`, every 3 min + maintenance; tests *sync: …* |
| Reconciliation against Razorpay settlement reports | 🗓️ Phase 8 | Uses Razorpay's Payments/Settlements API once real keys exist. |
| Every donation proof anchored on Hyperledger Fabric (independent, multi-org tamper evidence) | ✅ | chaincode `RegisterDonationProof`; live test `tests/live/donation-proof-live.mjs` (7/7) |
| Release limits + ledger-enforced order | ✅ | Amount ≤ milestone target, confirmed total ≤ money captured (re-checked under row locks), one live release per milestone, milestones in order; chaincode refuses a transfer without an on-chain approval. Reconcile checks payouts vs ledger and over-release. |
| Refunds to the original payment method | ✅ | `POST /api/admin/donations/:id/refund` (administrator + step-up); Razorpay refund with idempotency key = donation id; row locks; refused if it would cut into paid-out money; negative ledger entry; reconcile-aware. Tests in `phase8.test.js` |
| One payout reference per transfer | ✅ | unique `lower(reference)` across live releases (finding P8-1) |
| Cooling-off for new bank details, payout API integration | 🗓️ Phase 8 | Payouts are made outside FundTrace and recorded by reference; bank details are never stored by us. |
| Fraud: per-donation cap, per-donor hourly velocity, per-IP rate limits, large-amount review flags + alerts | ✅ | `config.fraud`; test *fraud controls…*; `GET /api/admin/donations/flagged` |
| Device / IP anomaly scoring, ML risk | 🗓️ Phase 8 | Today's rules are deterministic thresholds. |

## 3. Data protection

| Control | Status | Evidence / notes |
|---|---|---|
| HTTPS everywhere: app redirects/refuses plain HTTP in production; HSTS 1 y + includeSubDomains + preload | ✅ | `app.js` (`FORCE_HTTPS`), test *security headers* |
| TLS 1.2+ termination | ☁️ | Configured at the reverse proxy / CDN (Cloudflare: minimum TLS 1.2, "Full (strict)"). |
| Sensitive data encrypted at rest: MFA secrets (AES-256-GCM, versioned format for key rotation) | ✅ | `utils/secretBox.js`; test *AES-256-GCM secret box detects tampering* |
| Document encryption: **envelope** AES-256-GCM (per-file DEK wrapped by master key; AAD binds blob ↔ doc id ↔ hash; hash re-verified on every decrypt) | ✅ | `utils/docCrypto.js`; `document.test.js` (ciphertext at rest, bit-flip, swapped blob, tamper → refused + alert) |
| Private document store separate from public media (never served; private bucket in prod) | ✅ | `media/privateStorage.js`; prod requires distinct key + bucket |
| Digital signatures on donation receipts (Ed25519, published key set with kid, offline-verifiable) | ✅ | `utils/signing.js`, `GET /api/keys`; receipt tests incl. offline verification |
| Merkle batching of donation proofs (domain-separated, odd-node promotion, CVE-2012-2459-safe), browser-side proof re-verification | ✅ | `utils/merkle.js`, `frontend/src/lib/merkle.js`; `merkle.test.js`; live `merkle-live.mjs` |
| Keys in a KMS/HSM, not in code | 🟡 | Keys come only from the environment (never in code or git, verified by scan). Production should inject them from a secret manager (AWS Secrets Manager / GCP Secret Manager / Doppler). Code needs no change. |
| No card data stored: PCI handled by Razorpay (tokenised Checkout) | ✅ | We only see order/payment ids. |
| Data minimisation: IPs and user agents in sessions dropped after 30 days; no donor identity in proofs or chain; images stripped of EXIF/GPS; logs never contain passwords, tokens or codes (scrubbed) | ✅ | `scripts/maintenance.js`, `services/audit.service.js#scrub`, `media/imageProcessor.js`; test *owner upload → … EXIF/GPS stripped* |

## 4. Application security (OWASP Top 10)

| Control | Status | Evidence / notes |
|---|---|---|
| SQL injection: parameterised queries everywhere (no string-built SQL with user input) | ✅ | `db/pool.js`; dynamic identifiers in reconcile are fixed allow-lists |
| XSS: React escaping + **strict CSP** for the SPA (only Razorpay, Turnstile, Google Fonts, media CDN); deny-all CSP on the JSON API; uploaded media served with `sandbox` CSP | ✅ | `app.js#webCsp`; test *security headers* |
| CSRF: API uses `Authorization` headers (not cookies); the cookie endpoints use `SameSite=Strict` plus an Origin / Sec-Fetch-Site check | ✅ | `sameOriginOnly`; test *cookie endpoints reject cross-site browser requests* |
| Strict input validation (zod) with body-size limits (100 KB JSON, 8 MB images); malformed input returns 400, not 500 | ✅ | tests *oversized JSON*, *malformed JSON* |
| Object-level authorization (IDOR) on every object | ✅ | Ownership checks in campaign, image and donation services; drafts invisible through every endpoint. Tests *IDOR: an image id from another campaign…*, *chain endpoints do not reveal that a draft exists* |
| Rate limits: global + per-route (auth, MFA, session refresh, donations, uploads, ledger-reading verification endpoints); client IP taken from `X-Forwarded-For` only for the configured proxy hops (`TRUST_PROXY_HOPS`) | ✅ | routes; test *F1: … cannot spoof its IP* |
| Payment webhook signatures verified (HMAC over the raw body, constant-time), event-id dedup | ✅ | `razorpay.service.js`; webhook tests |
| **Webhook exposure**: only a dedicated gateway is reachable through the tunnel; it accepts one route, verifies the HMAC itself and enforces size, time and rate limits | ✅ | `scripts/webhook-gateway.js`, `gateway.test.js`; verified live end-to-end with the real secret |
| File uploads: real decode, format allow-list, decompression-bomb limit, re-encode, content-hashed keys, path-traversal-proof serving | ✅ | `image.test.js` |
| WAF + DDoS protection | ☁️ | Cloudflare in front of app and media (managed WAF rules, rate limiting, Bot Fight Mode). |
| Dependencies patched and scanned | ✅ | `npm audit` = 0 vulnerabilities in both apps (zod 4.6.7, react-router 7.18.7, sharp 0.35.6 upgraded for advisories); CI fails on high/critical; add Dependabot |
| Secrets kept out of the repo | ✅ | `.gitignore`; gitleaks in CI; history scan clean |
| Production refuses insecure configuration (weak JWT secret, insecure cookies, missing MFA key, test Turnstile key, localhost CORS, local media) | ✅ | `config/env.js` |

## 4b. Blockchain network (Hyperledger Fabric, Phase 5)

| Control | Status | Evidence / notes |
|---|---|---|
| Three independent organizations, each with its own MSP, peer, chaincode server and client identity (PlatformMSP, VerificationMSP, AuditorMSP) | ✅ | `fabric/network/*.yaml`, `fabric/scripts/ft-*.sh` |
| **Role-bound authority in chaincode**: default-deny; each write owned by one org (campaign approval → Verification; donations/documents/Merkle → Platform; audit anchors → Auditor); peer/orderer certificates can never write; reads for members only | ✅ | `chaincode/fundtrace/lib/access.js`; `tests/orgs.test.js` (full matrix offline); `tests/live/authz-matrix-live.mjs` (54 live checks) |
| **Endorsement policy** `OutOf(2, Platform, Verification, Auditor)`: no single org can write alone; one org down is tolerated | ✅ | live: single-org endorsement → `ENDORSEMENT_POLICY_FAILURE`; Auditor peer stopped → writes continue; two peers stopped → writes halt |
| Channel governance: config changes and chaincode upgrades need a MAJORITY of org admins | ✅ | `fabric/network/configtx.yaml` |
| Every on-chain record states which org signed it (`submitterMsp`), mirrored in the DB (`fabric_msp_id`) and API (`signed_by_org`) | ✅ | migration 010; live suites |
| TLS on all peer/orderer endpoints; orderer admin API with mutual TLS; host ports bound to 127.0.0.1 | ✅ | `compose.yaml` |
| No `docker.sock` in any container; memory caps; `no-new-privileges`; chaincode non-root, read-only rootfs, all caps dropped | ✅ | `compose.yaml`, `ft-deploy-chaincode.sh` |
| Org admin keys never leave WSL; only client (User1) keys are exported to the gitignored `backend/.fabric/` | ✅ | `ft-export-identities.sh` |
| Peer ↔ chaincode TLS, peer client-cert (mutual) TLS, per-org key custody (Fabric CA + HSM), multi-node Raft | 🗓️ Production | See open items O1–O4 in the Phase 5 audit |

## 5. Monitoring & response

| Control | Status | Evidence / notes |
|---|---|---|
| Audit log of auth events, money movements and admin actions | ✅ | `services/audit.service.js` (login ok/fail, lockout, MFA, re-auth, password and email change, donation created/captured/flagged, signature failures, approvals and rejections, image moderation, reconciliation) |
| **Tamper-resistant** storage: hash-chained in Postgres, append-only by trigger, verifiable on demand | ✅ | `GET /api/admin/audit/verify`; test *audit log is hash-chained and append-only* |
| Periodic anchoring of the audit-chain head on Fabric (external tamper evidence), signed by the **Independent Auditor** org; chaincode rejects rollback/fork; verification fails on an unexplained earlier stream (wholesale rewrite) | ✅ | `services/auditAnchor.service.js` (hourly + `npm run maintenance` + `POST /api/admin/audit/anchor`), `GET /api/admin/audit/anchors`; live `tests/live/app-live.mjs` reproduces a superuser rewrite and detects it |
| Real-time alerts (lockouts, signature failures, amount mismatches, flagged donations, reconciliation failure, broken chain) | ✅ | `ALERT_WEBHOOK_URL` (Slack/Discord/Teams-compatible) |
| Incident response plan, tested backups, disaster recovery | 🟡 | Runbook in §7 below; backup command in §8. Restore drills happen at deployment. |
| Internal security review of Phases 6–8 | ✅ | [SECURITY-AUDIT-PHASE8.md](SECURITY-AUDIT-PHASE8.md): 6 findings fixed (payout-reference reuse, evidence/submission race, refund reconciliation, explorer error mapping, privacy rights, refunds) |
| External penetration test, bug bounty | 🗓️ before public launch | Not done. |

## 6. Compliance & process

| Item | Status / notes |
|---|---|
| PCI DSS | Out of scope by design: Razorpay Checkout (PCI-DSS Level 1) handles card data; we're SAQ-A-like. |
| KYC / AML | 🗓️ Phase 8 (**not built**): campaign-creator KYC before any fund release (Razorpay Route linked-account KYC). Today releases rely on administrator review only. |
| India DPDP Act 2023 / GDPR | ✅ data export (`GET /auth/me/export`) and account deletion by anonymisation (`POST /auth/me/delete`, step-up) with a documented retention exception for financial records and audit-log IPs; minimal data; session-IP minimisation job. Privacy & cookie notice at `/privacy` (frontend `pages/Privacy.jsx`): one strictly-necessary cookie (`ft_refresh`), no analytics/advertising cookies, no tokens in localStorage; third-party domains (Razorpay checkout, Google sign-in, Cloudflare Turnstile) named. Marked as an academic-project notice; a grievance officer must be named before any real launch. |
| Money-transmitter / payment-aggregator rules | Funds are collected by Razorpay (RBI-licensed PA), not held by FundTrace. |
| Separate dev / staging / prod | Config fails closed in prod; separate DBs; demo seed refuses to run in prod. |
| Code review + security checks in CI | ✅ `.github/workflows/ci.yml`: tests, `npm audit`, gitleaks, CodeQL. Protect `main` with required reviews (GitHub setting). |

---

## 7. Incident response runbook (short form)

1. **Detect:** an alert fires (`ALERT_WEBHOOK_URL`), or reconciliation or chain verification fails.
2. **Contain:**
   - Revoke sessions: `DELETE FROM sessions WHERE user_id = …`, or all of them.
   - Rotate `JWT_SECRET`. This logs everyone out.
   - Disable an account: `UPDATE users SET is_active = false …`.
   - Pause donations by unsetting the Razorpay keys, which returns 503 honestly.
3. **Investigate:**
   - `GET /api/admin/audit` (filter by `action`).
   - `GET /api/admin/audit/verify` and `/reconcile`.
   - Compare against the on-chain proofs (`/api/donations/:id/proof`).
4. **Eradicate & recover:** patch, redeploy, restore from backup if needed (§8), reconcile again.
5. **Notify:** affected users, and CERT-In within 6 hours for reportable incidents (India). Then hold a
   post-mortem.

## 8. Operations

- **Backups:**
  - Run `pg_dump -Fc fundtrace > fundtrace-$(date +%F).dump` daily.
  - Keep 30 days, encrypted, off-site.
  - Restore monthly into staging and run `npm run maintenance`. Reconciliation must report `ok`.
- **No public URL yet:** payments are confirmed by the checkout callback plus the payment-status
  sync job, so webhooks are optional. Add them later when the app has a domain.
- **Webhook tunnel (dev):** run `npm run webhook:tunnel` in `backend`. Only the gateway is exposed.
  Cloudflare's free quick-tunnel service was rate-limiting (HTTP 429) from this network on
  2026-12-08. For a stable URL, use a named tunnel on your Cloudflare account:
  `cloudflared tunnel login` → `cloudflared tunnel create fundtrace-webhooks` → route a hostname →
  point it at `http://127.0.0.1:4001`.
- **Production media:** use a Cloudflare R2 bucket (private) with a custom domain on Cloudflare as
  the CDN, and set `MEDIA_DRIVER=s3`, `S3_*` and `MEDIA_PUBLIC_BASE_URL=https://media.<domain>`.
- **Scheduled jobs:** run `npm run maintenance` hourly. It handles retention and reconciliation and
  exits with code 2 on a discrepancy.
