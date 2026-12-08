// Security audit trail + real-time alerting.
// Rows go to audit_log, which Postgres hash-chains and makes append-only (migration 005). Auditing
// must never break the request it describes: failures are logged loudly, not thrown.
import { query } from '../db/pool.js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';

// Events that page a human (via ALERT_WEBHOOK_URL) in addition to being recorded.
const ALERT_ACTIONS = new Set([
  'auth.lockout',
  'auth.mfa_disabled',
  'auth.reauth_failed',
  'payment.signature_invalid',
  'payment.webhook_signature_invalid',
  'payment.amount_mismatch',
  'donation.flagged',
  'ledger.reconcile_failed',
  'audit.chain_broken',
]);

const SENSITIVE_KEYS = /password|secret|token|code|signature|otp/i;

function scrub(meta) {
  if (!meta || typeof meta !== 'object') return meta ?? null;
  return Object.fromEntries(Object.entries(meta).map(([k, v]) => [k, SENSITIVE_KEYS.test(k) ? '[redacted]' : v]));
}

/**
 * Record an audit event.
 * @param {string} action   dotted verb, e.g. 'auth.login_failed', 'campaign.approve'
 * @param {object} opts     { actorId, entityType, entityId, metadata, ip }
 */
export async function record(action, { actorId = null, entityType = null, entityId = null, metadata = null, ip = null } = {}) {
  const meta = scrub(metadata);
  try {
    await query(
      `INSERT INTO audit_log (actor_id, action, entity_type, entity_id, metadata, ip_address)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [actorId, action, entityType, entityId, meta ? JSON.stringify(meta) : null, ip || null],
    );
  } catch (e) {
    logger.error(`AUDIT WRITE FAILED for ${action}: ${e.message}`);
  }
  if (ALERT_ACTIONS.has(action)) alert(action, { actorId, entityType, entityId, metadata: meta, ip });
}

/** Fire-and-forget alert to an incoming webhook (Slack/Discord/Teams compatible `text` payload). */
export function alert(action, details) {
  logger.warn(`SECURITY ALERT ${action} ${JSON.stringify(details)}`);
  if (!config.security.alertWebhookUrl) return;
  fetch(config.security.alertWebhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: `[FundTrace ${config.env}] ${action}`, content: `[FundTrace ${config.env}] ${action}`, details }),
    signal: AbortSignal.timeout(5000),
  }).catch((e) => logger.error(`Alert delivery failed: ${e.message}`));
}

/** Recompute the whole audit hash chain inside Postgres. Returns { ok, entries, brokenAtSeq }. */
export async function verifyChain() {
  return verifyHashChain('audit_log', 'ft_audit_payload');
}

export async function verifyHashChain(table, payloadFn) {
  // Table/function names are fixed identifiers from code, never user input.
  if (!['audit_log', 'ledger_entries'].includes(table)) throw new Error('bad table');
  const { rows } = await query(
    `SELECT seq, prev_hash, entry_hash,
            ft_chain_hash(prev_hash, ${payloadFn}(t)) AS recomputed,
            lag(entry_hash) OVER (ORDER BY seq) AS expected_prev
     FROM ${table} t ORDER BY seq`,
  );
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const prevOk = i === 0 ? r.prev_hash === '0'.repeat(64) : r.prev_hash === r.expected_prev;
    if (!prevOk || r.recomputed !== r.entry_hash) return { ok: false, entries: rows.length, brokenAtSeq: Number(r.seq) };
  }
  return { ok: true, entries: rows.length, head: rows.at(-1)?.entry_hash ?? null };
}

export async function list({ limit = 100, action } = {}) {
  const params = [Math.min(limit, 500)];
  let where = '';
  if (action) { params.push(`${action}%`); where = 'WHERE action LIKE $2'; }
  const { rows } = await query(
    `SELECT seq, actor_id, action, entity_type, entity_id, metadata, host(ip_address) AS ip, created_at, entry_hash
     FROM audit_log ${where} ORDER BY seq DESC LIMIT $1`,
    params,
  );
  return rows;
}
