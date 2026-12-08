#!/usr/bin/env node
// Scheduled maintenance (run e.g. hourly via cron / a scheduler):
//   - purge expired / idle / revoked sessions
//   - expire idempotency keys older than 24 h
//   - data minimisation: drop IP addresses + user agents from sessions older than 30 days
//   - expire stale 'created' donations (checkout abandoned > 24 h) -> 'failed'
//   - reconcile the ledger and verify both hash chains (alerts on any discrepancy)
// Usage: npm run maintenance
import { pool, query } from '../src/db/pool.js';
import { config } from '../src/config/env.js';
import { purgeExpired } from '../src/models/session.model.js';
import { reconcile } from '../src/services/reconcile.service.js';
import { syncPendingPayments } from '../src/services/donation.service.js';
import { createBatch } from '../src/services/merkle.service.js';

const out = {};
out.paymentSync = await syncPendingPayments(); // before expiring abandoned donations
out.merkleBatch = await createBatch();
out.sessionsPurged = await purgeExpired(config.session.idleSeconds);
out.idempotencyKeysExpired = (await query("DELETE FROM idempotency_keys WHERE created_at < now() - interval '24 hours'")).rowCount;
out.sessionPiiMinimised = (await query(
  "UPDATE sessions SET ip_address = NULL, user_agent = NULL WHERE created_at < now() - interval '30 days' AND (ip_address IS NOT NULL OR user_agent IS NOT NULL)",
)).rowCount;
out.abandonedDonationsExpired = (await query(
  "UPDATE donations SET status = 'failed' WHERE status = 'created' AND created_at < now() - interval '24 hours'",
)).rowCount;
const rec = await reconcile();
out.reconcile = { ok: rec.ok, mismatches: rec.mismatches.length, ledgerChainOk: rec.ledger_chain.ok, auditChainOk: rec.audit_chain.ok };

console.log(JSON.stringify(out, null, 2));
await pool.end();
process.exit(rec.ok ? 0 : 2);
