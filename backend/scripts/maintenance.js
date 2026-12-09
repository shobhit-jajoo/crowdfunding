#!/usr/bin/env node
// Scheduled maintenance (run e.g. hourly via cron / a scheduler):
//   - purge expired / idle / revoked sessions
//   - expire idempotency keys older than 24 h
//   - data minimisation: drop IP addresses + user agents from sessions older than 30 days
//   - expire stale 'created' donations (checkout abandoned > 24 h) -> 'failed'
//   - reconcile the ledger and verify both hash chains (alerts on any discrepancy)
//   - anchor the audit-log head on Fabric as the Auditor org (when Fabric is enabled)
// Usage: npm run maintenance
import { pool, query } from '../src/db/pool.js';
import { config } from '../src/config/env.js';
import { purgeExpired } from '../src/models/session.model.js';
import { reconcile } from '../src/services/reconcile.service.js';
import { syncPendingPayments } from '../src/services/donation.service.js';
import { createBatch } from '../src/services/merkle.service.js';
import { anchorAuditHead } from '../src/services/auditAnchor.service.js';
import { retryBacklog } from '../src/services/chainSync.service.js';

const out = {};
out.paymentSync = await syncPendingPayments(); // before expiring abandoned donations
out.merkleBatch = await createBatch();
out.chainSync = await retryBacklog({ limit: 500 }); // pending/failed ledger writes
out.sessionsPurged = await purgeExpired(config.session.idleSeconds);
out.idempotencyKeysExpired = (await query("DELETE FROM idempotency_keys WHERE created_at < now() - interval '24 hours'")).rowCount;
out.sessionPiiMinimised = (await query(
  "UPDATE sessions SET ip_address = NULL, user_agent = NULL WHERE created_at < now() - interval '30 days' AND (ip_address IS NOT NULL OR user_agent IS NOT NULL)",
)).rowCount;
out.abandonedDonationsExpired = (await query(
  "UPDATE donations SET status = 'failed' WHERE status = 'created' AND created_at < now() - interval '24 hours'",
)).rowCount;
const rec = await reconcile();
out.reconcile = { ok: rec.ok, mismatches: rec.mismatches.length, ledgerChainOk: rec.ledger_chain.ok, auditChainOk: rec.audit_chain.ok, releaseMismatches: rec.release_mismatches.length };
const anchor = await anchorAuditHead(); // last, so the anchored head includes everything above
out.auditAnchor = { anchored: anchor.anchored, reason: anchor.reason ?? null, seq: anchor.anchor?.seq ?? null };

console.log(JSON.stringify(out, null, 2));
await pool.end();
process.exit(rec.ok ? 0 : 2);
