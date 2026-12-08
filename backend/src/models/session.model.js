// Session store access. Stores only the SHA-256 hash of refresh tokens. All queries parameterized.
import { query } from '../db/pool.js';

export async function createSession({ userId, refreshHash, userAgent, ip, absoluteExpiresAt }) {
  const { rows } = await query(
    `INSERT INTO sessions (user_id, refresh_hash, user_agent, ip_address, absolute_expires_at)
     VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [userId, refreshHash, userAgent || null, ip || null, absoluteExpiresAt],
  );
  return rows[0];
}

export async function findByRefreshHash(refreshHash) {
  const { rows } = await query('SELECT * FROM sessions WHERE refresh_hash = $1', [refreshHash]);
  return rows[0] || null;
}

// Rotate: replace the stored hash and bump last_used_at (single-use refresh tokens).
export async function rotate(id, newRefreshHash) {
  const { rows } = await query(
    `UPDATE sessions SET refresh_hash = $2, last_used_at = now() WHERE id = $1 RETURNING *`,
    [id, newRefreshHash],
  );
  return rows[0];
}

export async function deleteById(id) {
  await query('DELETE FROM sessions WHERE id = $1', [id]);
}

export async function deleteByUser(userId) {
  await query('DELETE FROM sessions WHERE user_id = $1', [userId]);
}

export async function countForUser(userId) {
  const { rows } = await query('SELECT count(*)::int AS n FROM sessions WHERE user_id = $1', [userId]);
  return rows[0].n;
}

export async function markReauthenticated(id) {
  await query('UPDATE sessions SET reauth_at = now() WHERE id = $1', [id]);
}

/** Revoke every session for the user except (optionally) one to keep. */
export async function deleteOthers(userId, keepId) {
  await query('DELETE FROM sessions WHERE user_id = $1 AND id <> $2', [userId, keepId]);
}

/** Retention: purge sessions past their hard cap or idle beyond the window. */
export async function purgeExpired(idleSeconds) {
  const { rowCount } = await query(
    `DELETE FROM sessions WHERE absolute_expires_at < now() OR revoked_at IS NOT NULL
       OR last_used_at < now() - make_interval(secs => $1)`,
    [idleSeconds],
  );
  return rowCount;
}
