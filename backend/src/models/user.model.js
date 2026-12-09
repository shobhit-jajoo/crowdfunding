// User data access. All queries are parameterized. Never selects password_hash into public shapes.
import { query } from '../db/pool.js';

// Columns needed for credential checks — NEVER returned to clients.
const SECRET_COLUMNS = `id, email, full_name, role, is_active, mfa_enabled, password_hash, failed_login_count,
  locked_until, mfa_secret_enc, mfa_pending_enc, mfa_recovery_hashes, mfa_last_step, google_sub,
  (password_hash IS NOT NULL) AS has_password, (google_sub IS NOT NULL) AS google_linked, email_verified_at,
  (SELECT count(*)::int FROM webauthn_credentials w WHERE w.user_id = users.id) AS passkey_count`;

const PUBLIC_COLUMNS = `id, email, full_name, role, is_active, mfa_enabled, created_at, updated_at,
  (password_hash IS NOT NULL) AS has_password, (google_sub IS NOT NULL) AS google_linked, email_verified_at,
  (SELECT count(*)::int FROM webauthn_credentials w WHERE w.user_id = users.id) AS passkey_count`;

export async function createUser({ email, fullName, passwordHash, role }) {
  const { rows } = await query(
    `INSERT INTO users (email, full_name, password_hash, role)
     VALUES ($1, $2, $3, $4)
     RETURNING ${PUBLIC_COLUMNS}`,
    [email, fullName, passwordHash, role],
  );
  return rows[0];
}

// Includes password_hash — for login verification ONLY. Do not return to clients.
export async function findByEmailWithHash(email) {
  const { rows } = await query(
    `SELECT ${SECRET_COLUMNS} FROM users WHERE lower(email) = lower($1) LIMIT 1`,
    [email],
  );
  return rows[0] || null;
}

export async function findById(id) {
  const { rows } = await query(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE id = $1`, [id]);
  return rows[0] || null;
}

export async function emailExists(email) {
  const { rows } = await query('SELECT 1 FROM users WHERE lower(email) = lower($1) LIMIT 1', [email]);
  return rows.length > 0;
}

export async function findByIdWithSecrets(id) {
  const { rows } = await query(`SELECT ${SECRET_COLUMNS} FROM users WHERE id = $1`, [id]);
  return rows[0] || null;
}

// ---------------- lockout ----------------

/**
 * Count a failed credential/MFA attempt atomically. Every `threshold` consecutive failures lock the
 * account, doubling each time (15, 30, 60 … min, capped at 24 h). Returns { count, lockedUntil }.
 */
export async function recordFailedLogin(id, threshold, minutes) {
  const { rows } = await query(
    `UPDATE users SET
       failed_login_count = failed_login_count + 1,
       locked_until = CASE WHEN (failed_login_count + 1) % $2 = 0
         THEN now() + make_interval(mins => LEAST($3 * power(2, (failed_login_count + 1) / $2 - 1), 1440)::int)
         ELSE locked_until END
     WHERE id = $1 RETURNING failed_login_count, locked_until`,
    [id, threshold, minutes],
  );
  return { count: rows[0]?.failed_login_count ?? 0, lockedUntil: rows[0]?.locked_until ?? null };
}

export async function recordSuccessfulLogin(id) {
  await query(
    'UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = now() WHERE id = $1',
    [id],
  );
}

// ---------------- credentials ----------------

export async function setPassword(id, passwordHash) {
  await query('UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1', [id, passwordHash]);
}

export async function setEmail(id, email) {
  const { rows } = await query(`UPDATE users SET email = $2, email_verified_at = NULL WHERE id = $1 RETURNING ${PUBLIC_COLUMNS}`, [id, email]);
  return rows[0];
}

// ---------------- MFA ----------------

export async function setPendingMfa(id, sealed) {
  await query('UPDATE users SET mfa_pending_enc = $2 WHERE id = $1', [id, sealed]);
}

export async function enableMfa(id, sealed, recoveryHashes, step) {
  await query(
    `UPDATE users SET mfa_enabled = TRUE, mfa_secret_enc = $2, mfa_pending_enc = NULL,
            mfa_recovery_hashes = $3, mfa_last_step = $4
     WHERE id = $1`,
    [id, sealed, recoveryHashes, step],
  );
}

export async function disableMfa(id) {
  await query(
    `UPDATE users SET mfa_enabled = FALSE, mfa_secret_enc = NULL, mfa_pending_enc = NULL,
            mfa_recovery_hashes = '{}', mfa_last_step = NULL
     WHERE id = $1`,
    [id],
  );
}

/** Accept a TOTP time-step only if it is newer than the last accepted one (atomic replay guard). */
export async function advanceMfaStep(id, step) {
  const { rowCount } = await query(
    'UPDATE users SET mfa_last_step = $2 WHERE id = $1 AND (mfa_last_step IS NULL OR mfa_last_step < $2)',
    [id, step],
  );
  return rowCount === 1;
}

/** Atomically consume a one-time recovery code (by hash). True if it existed. */
export async function consumeRecoveryCode(id, codeHash) {
  const { rowCount } = await query(
    `UPDATE users SET mfa_recovery_hashes = array_remove(mfa_recovery_hashes, $2)
     WHERE id = $1 AND $2 = ANY(mfa_recovery_hashes)`,
    [id, codeHash],
  );
  return rowCount === 1;
}

export async function setRecoveryCodes(id, hashes) {
  await query('UPDATE users SET mfa_recovery_hashes = $2 WHERE id = $1', [id, hashes]);
}

// ---------------- Google identity ----------------

export async function findByGoogleSub(sub) {
  const { rows } = await query(`SELECT ${SECRET_COLUMNS} FROM users WHERE google_sub = $1`, [sub]);
  return rows[0] || null;
}

/** New account from a verified Google identity: no password, email marked verified. */
export async function createGoogleUser({ email, fullName, role, sub }) {
  const { rows } = await query(
    `INSERT INTO users (email, full_name, password_hash, role, google_sub, email_verified_at)
     VALUES ($1, $2, NULL, $3, $4, now()) RETURNING ${SECRET_COLUMNS}`,
    [email, fullName, role, sub],
  );
  return rows[0];
}

export async function linkGoogle(id, sub) {
  await query('UPDATE users SET google_sub = $2 WHERE id = $1', [id, sub]);
}

export async function unlinkGoogle(id) {
  await query('UPDATE users SET google_sub = NULL WHERE id = $1', [id]);
}
