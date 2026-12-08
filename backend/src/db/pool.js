// PostgreSQL connection pool + a thin query helper that ENFORCES parameterized queries.
import pg from 'pg';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';

const { Pool } = pg;

export const pool = new Pool(
  config.db.connectionString
    ? { connectionString: config.db.connectionString }
    : {
        host: config.db.host,
        port: config.db.port,
        user: config.db.user,
        password: config.db.password,
        database: config.db.database,
      },
);

pool.on('error', (err) => logger.error('Unexpected idle PG client error:', err));

/**
 * Run a parameterized query. Always pass user data via `params`, never string-interpolated.
 * @param {string} text  SQL with $1, $2, ... placeholders
 * @param {Array}  params
 */
export function query(text, params = []) {
  return pool.query(text, params);
}

/** Run a set of statements inside a transaction. `fn` receives a dedicated client. */
export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

export async function healthCheck() {
  const { rows } = await pool.query('SELECT 1 AS ok');
  return rows[0]?.ok === 1;
}
