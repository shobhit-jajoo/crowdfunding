// Email verification: proves the account holder controls the address. A random 256-bit token is emailed as a
// link; only its SHA-256 is stored. Tokens are single-use, expire after 24 h, and are bound to the address
// they were sent to (changing the email invalidates them). The link carries the token in the URL #fragment,
// so it never reaches server logs or Referer headers; the page posts it to the API.
import { query, withTransaction } from '../db/pool.js';
import { ApiError } from '../utils/ApiError.js';
import { randomToken, sha256Hex } from '../utils/crypto.js';
import { config } from '../config/env.js';
import { sendMail } from '../utils/mailer.js';
import { logger } from '../utils/logger.js';
import * as audit from './audit.service.js';

const TTL_HOURS = 24;
const RESEND_GAP_SECONDS = 60;

export async function sendVerification(user, { force = false } = {}) {
  const { rows: [u] } = await query('SELECT id, email, full_name, email_verified_at FROM users WHERE id=$1', [user.id]);
  if (!u) throw ApiError.notFound('Account not found');
  if (u.email_verified_at) return { already_verified: true };
  if (!force) {
    const { rows: [last] } = await query(
      "SELECT created_at FROM email_tokens WHERE user_id=$1 AND purpose='verify_email' ORDER BY created_at DESC LIMIT 1", [u.id],
    );
    if (last && Date.now() - new Date(last.created_at).getTime() < RESEND_GAP_SECONDS * 1000) {
      throw new ApiError(429, 'A verification email was just sent. Please wait a minute before asking again.');
    }
  }
  const token = randomToken();
  await withTransaction(async (client) => {
    // only the newest link works
    await client.query("UPDATE email_tokens SET used_at = now() WHERE user_id=$1 AND purpose='verify_email' AND used_at IS NULL", [u.id]);
    await client.query(
      `INSERT INTO email_tokens (user_id, purpose, token_hash, email, expires_at)
       VALUES ($1, 'verify_email', $2, $3, now() + make_interval(hours => $4))`,
      [u.id, sha256Hex(token), u.email, TTL_HOURS],
    );
  });
  const link = `${config.email.appBaseUrl}/verify-email#token=${token}`;
  try {
    await sendMail({
      to: u.email,
      subject: 'Confirm your email for FundTrace',
      text: `Hi ${u.full_name},\n\nConfirm this email address for your FundTrace account:\n${link}\n\nThe link works once and expires in ${TTL_HOURS} hours. If you did not create an account, ignore this email.`,
      html: `<p>Hi ${escapeHtml(u.full_name)},</p><p>Confirm this email address for your FundTrace account:</p><p><a href="${link}">Confirm my email</a></p><p>The link works once and expires in ${TTL_HOURS} hours. If you did not create an account, ignore this email.</p>`,
    });
  } catch (e) {
    logger.error(`verification email to user ${u.id} failed: ${e.message}`);
    throw new ApiError(502, 'We could not send the email right now, please try again later');
  }
  await audit.record('auth.email_verification_sent', { actorId: u.id, entityType: 'user', entityId: u.id });
  return { sent: true };
}

/** Best effort at sign-up: an email outage must not block registration (the user can resend). */
export async function sendVerificationQuietly(user) {
  try { await sendVerification(user, { force: true }); } catch (e) { logger.warn(`verification email not sent: ${e.message}`); }
}

export async function verify(token) {
  const invalid = ApiError.badRequest('This verification link is invalid or has expired. Ask for a new one from Account security.');
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw invalid;
  const userId = await withTransaction(async (client) => {
    const { rows: [t] } = await client.query(
      `UPDATE email_tokens SET used_at = now()
       WHERE token_hash=$1 AND purpose='verify_email' AND used_at IS NULL AND expires_at > now()
       RETURNING user_id, email`,
      [sha256Hex(token)],
    );
    if (!t) throw invalid;
    const { rowCount } = await client.query(
      'UPDATE users SET email_verified_at = now() WHERE id=$1 AND lower(email) = lower($2) AND is_active',
      [t.user_id, t.email],
    );
    if (!rowCount) throw invalid; // the address changed since the link was sent
    return t.user_id;
  });
  await audit.record('auth.email_verified', { actorId: userId, entityType: 'user', entityId: userId });
  return { verified: true };
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
