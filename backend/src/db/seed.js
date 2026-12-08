// Database seeding. Intentionally minimal in Phase 1 — real seed data (demo admin, sample
// campaigns) is added in Phase 2 once auth/password hashing exists. Kept runnable so the npm
// script works and CI has a hook.
import { pool } from './pool.js';
import { logger } from '../utils/logger.js';

async function run() {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM users');
  logger.info(`Seed check: ${rows[0].n} user(s) present. No Phase 1 seed data to insert yet.`);
}

run()
  .then(() => pool.end())
  .catch(async (e) => {
    await pool.end().catch(() => {});
    console.error(e);
    process.exit(1);
  });
