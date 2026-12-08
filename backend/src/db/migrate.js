// Simple forward-only SQL migration runner.
// Applies every *.sql file in ./migrations (sorted by name) that hasn't been applied yet,
// each inside its own transaction, and records it in schema_migrations.
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';
import { logger } from '../utils/logger.js';

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

async function run() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename   TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);

  const applied = new Set(
    (await pool.query('SELECT filename FROM schema_migrations')).rows.map((r) => r.filename),
  );

  const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
  const pending = files.filter((f) => !applied.has(f));

  if (pending.length === 0) {
    logger.info('No pending migrations.');
    return;
  }

  for (const file of pending) {
    const sql = await readFile(join(migrationsDir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
      await client.query('COMMIT');
      logger.info(`Applied migration: ${file}`);
    } catch (e) {
      await client.query('ROLLBACK');
      logger.error(`Migration failed: ${file}`, e.message);
      throw e;
    } finally {
      client.release();
    }
  }
  logger.info(`Done. Applied ${pending.length} migration(s).`);
}

run()
  .then(() => pool.end())
  .catch(async (e) => {
    await pool.end().catch(() => {});
    console.error(e);
    process.exit(1);
  });
