// Server bootstrap.
import { createApp } from './app.js';
import { config } from './config/env.js';
import { logger } from './utils/logger.js';
import { pool } from './db/pool.js';
import { syncPendingPayments } from './services/donation.service.js';
import { createBatch } from './services/merkle.service.js';
import { anchorAuditHead } from './services/auditAnchor.service.js';
import { retryBacklog } from './services/chainSync.service.js';

const app = createApp();

const server = app.listen(config.port, () => {
  logger.info(`FundTrace API listening on http://localhost:${config.port} (${config.env})`);
});

// Webhook-free payment confirmation: reconcile pending donations with Razorpay every 3 minutes.
const syncTimer = setInterval(() => {
  syncPendingPayments().catch((e) => logger.error(`payment sync crashed: ${e.message}`));
}, 3 * 60 * 1000);
syncTimer.unref();

// Merkle batching of new donation proofs every 15 minutes (one on-chain tx per batch).
const merkleTimer = setInterval(() => {
  createBatch().catch((e) => logger.error(`merkle batch crashed: ${e.message}`));
}, 15 * 60 * 1000);
merkleTimer.unref();

// External tamper evidence: the Auditor org anchors the audit-log head on Fabric (default hourly).
const anchorTimer = config.fabric.auditAnchorIntervalMinutes > 0 ? setInterval(() => {
  anchorAuditHead().catch((e) => logger.error(`audit anchor crashed: ${e.message}`));
}, config.fabric.auditAnchorIntervalMinutes * 60 * 1000) : null;
anchorTimer?.unref();

// Phase 6 sync worker: anything that could not reach the ledger (Fabric down, WSL asleep) is retried here.
const chainTimer = config.fabric.chainSyncIntervalMinutes > 0 ? setInterval(() => {
  retryBacklog().catch((e) => logger.error(`chain sync crashed: ${e.message}`));
}, config.fabric.chainSyncIntervalMinutes * 60 * 1000) : null;
chainTimer?.unref();

async function shutdown(signal) {
  clearInterval(syncTimer);
  clearInterval(merkleTimer);
  if (anchorTimer) clearInterval(anchorTimer);
  if (chainTimer) clearInterval(chainTimer);
  logger.info(`${signal} received — shutting down`);
  server.close(async () => {
    await pool.end().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
['SIGINT', 'SIGTERM'].forEach((s) => process.on(s, () => shutdown(s)));
