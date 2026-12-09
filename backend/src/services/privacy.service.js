// Privacy (Phase 8, India DPDP Act 2023 / GDPR-style rights): a user can download their personal data
// and delete their account.
//
// Deletion ANONYMISES rather than erasing rows: donations, payouts, the money ledger and the audit log are
// financial / security records that must be kept, and several are append-only by design. What identifies
// the person is removed: email, name, password, Google link, MFA secrets, sessions; their donations become
// anonymous and their public donation messages are cleared. The audit log keeps the user id and IP
// addresses of past security events (documented retention exception: fraud prevention and accountability).
import { query, withTransaction } from '../db/pool.js';
import { ApiError } from '../utils/ApiError.js';
import * as audit from './audit.service.js';

const rupees = (paise) => Math.round(Number(paise) / 100);

export async function exportData(user) {
  const one = async (sql, params) => (await query(sql, params)).rows;
  const [profile] = await one(
    `SELECT id, email, full_name, role, created_at, last_login_at, mfa_enabled, email_verified_at,
            (google_sub IS NOT NULL) AS google_linked, (password_hash IS NOT NULL) AS has_password
     FROM users WHERE id=$1`, [user.id]);
  const sessions = await one(
    'SELECT created_at, last_used_at, absolute_expires_at, revoked_at, ip_address::text AS ip_address, user_agent FROM sessions WHERE user_id=$1 ORDER BY created_at DESC',
    [user.id]);
  const donations = await one(
    `SELECT d.id, d.campaign_id, c.title AS campaign_title, d.amount, d.currency, d.status, d.is_anonymous, d.message,
            d.created_at, d.captured_at, d.refunded_at
     FROM donations d JOIN campaigns c ON c.id = d.campaign_id WHERE d.donor_id=$1 ORDER BY d.created_at`, [user.id]);
  const campaigns = await one(
    'SELECT id, title, status, goal_amount, raised_amount, created_at FROM campaigns WHERE creator_id=$1 ORDER BY created_at', [user.id]);
  const documents = await one(
    'SELECT id, campaign_id, milestone_id, label, doc_type, original_name, sha256_hex, created_at FROM documents WHERE uploaded_by=$1 ORDER BY created_at',
    [user.id]);
  const passkeys = await one(
    "SELECT name, created_at, last_used_at, (device_type = 'multiDevice') AS synced FROM webauthn_credentials WHERE user_id=$1 ORDER BY created_at",
    [user.id]);
  const activity = await one(
    'SELECT action, entity_type, entity_id, ip_address::text AS ip_address, created_at FROM audit_log WHERE actor_id=$1 ORDER BY seq', [user.id]);
  await audit.record('privacy.export', { actorId: user.id, entityType: 'user', entityId: user.id });
  return {
    generated_at: new Date().toISOString(),
    notice: 'Your personal data held by FundTrace. Blockchain records contain only hashes, never personal data.',
    profile,
    sessions,
    passkeys,
    donations: donations.map((d) => ({ ...d, amount: rupees(d.amount) })),
    campaigns: campaigns.map((c) => ({ ...c, goal_amount: rupees(c.goal_amount), raised_amount: rupees(c.raised_amount) })),
    documents,
    activity,
  };
}

export async function deleteAccount(user, ctx = {}) {
  if (['administrator', 'auditor'].includes(user.role)) {
    throw ApiError.forbidden('Staff accounts are closed by another administrator (offboarding), not self-deleted');
  }
  await withTransaction(async (client) => {
    const { rows: [u] } = await client.query('SELECT id, deleted_at FROM users WHERE id=$1 FOR UPDATE', [user.id]);
    if (!u || u.deleted_at) throw ApiError.notFound('Account not found');
    // A creator answers to donors until every campaign is finished: completed, or never went live.
    const { rows: open } = await client.query(
      "SELECT title, status FROM campaigns WHERE creator_id=$1 AND status IN ('pending_approval','approved','active')", [user.id],
    );
    if (open.length) {
      throw ApiError.conflict(`Your campaign "${open[0].title}" is ${open[0].status.replace('_', ' ')}; accounts can be deleted once every campaign is completed or withdrawn`);
    }
    await client.query(
      `UPDATE users SET email = 'deleted+' || id || '@deleted.invalid', full_name = 'Deleted user', password_hash = NULL,
              google_sub = NULL, mfa_enabled = FALSE, mfa_secret_enc = NULL, mfa_pending_enc = NULL, mfa_recovery_hashes = '{}',
              email_verified_at = NULL, is_active = FALSE, deleted_at = now()
       WHERE id=$1`, [user.id]);
    await client.query('DELETE FROM sessions WHERE user_id=$1', [user.id]);
    await client.query('DELETE FROM webauthn_credentials WHERE user_id=$1', [user.id]);
    await client.query('DELETE FROM webauthn_challenges WHERE user_id=$1', [user.id]);
    await client.query('DELETE FROM email_tokens WHERE user_id=$1', [user.id]);
    // unpublished drafts are withdrawn (never shown publicly)
    await client.query("UPDATE campaigns SET status='cancelled' WHERE creator_id=$1 AND status IN ('draft','rejected')", [user.id]);
    await client.query('UPDATE donations SET is_anonymous = TRUE, message = NULL WHERE donor_id=$1', [user.id]);
  });
  await audit.record('privacy.account_deleted', { actorId: user.id, entityType: 'user', entityId: user.id, ip: ctx.ip });
}
