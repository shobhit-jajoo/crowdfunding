// Database seeding — creates one demo account per role (idempotent; safe to re-run).
// Admin/auditor accounts cannot be self-registered via the API, so they are provisioned here.
import { pool, query } from './pool.js';
import { hashPassword } from '../utils/password.js';
import { logger } from '../utils/logger.js';
import { config } from '../config/env.js';

// Demo accounts with known passwords must never exist in production.
if (config.isProd) {
  console.error('[seed] Refusing to seed demo accounts in production.');
  process.exit(1);
}

const DEMO_USERS = [
  { email: 'admin@fundtrace.local', full_name: 'Aditi Admin', role: 'administrator', password: 'Admin-Demo-2026' },
  { email: 'creator@fundtrace.local', full_name: 'Cara Creator', role: 'campaign_creator', password: 'Creator-Demo-2026' },
  { email: 'user@fundtrace.local', full_name: 'Uday User', role: 'contributor', password: 'User-Demo-2026' },
  { email: 'auditor@fundtrace.local', full_name: 'Avni Auditor', role: 'auditor', password: 'Auditor-Demo-2026' },
];

async function upsert(u) {
  const passwordHash = await hashPassword(u.password);
  const { rows } = await query('SELECT id FROM users WHERE lower(email) = lower($1)', [u.email]);
  if (rows.length) {
    await query('UPDATE users SET full_name=$2, password_hash=$3, role=$4, is_active=TRUE, email_verified_at=coalesce(email_verified_at, now()) WHERE id=$1',
      [rows[0].id, u.full_name, passwordHash, u.role]);
    return 'updated';
  }
  await query('INSERT INTO users (email, full_name, password_hash, role, email_verified_at) VALUES ($1,$2,$3,$4, now())',
    [u.email, u.full_name, passwordHash, u.role]);
  return 'created';
}

async function run() {
  for (const u of DEMO_USERS) {
    const action = await upsert(u);
    logger.info(`${action} ${u.role.padEnd(16)} ${u.email}  (password: ${u.password})`);
  }
  logger.info('Seed complete.');
}

run()
  .then(() => pool.end())
  .catch(async (e) => { await pool.end().catch(() => {}); console.error(e); process.exit(1); });
