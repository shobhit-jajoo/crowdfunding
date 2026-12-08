// User data access. All queries are parameterized. Never selects password_hash into public shapes.
import { query } from '../db/pool.js';

const PUBLIC_COLUMNS = 'id, email, full_name, role, is_active, created_at, updated_at';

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
    `SELECT id, email, full_name, role, is_active, password_hash
     FROM users WHERE lower(email) = lower($1) LIMIT 1`,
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
