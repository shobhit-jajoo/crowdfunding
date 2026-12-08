// Shared test helpers: start the app on an ephemeral port, make JSON requests, reset tables.
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { createUser } from '../src/models/user.model.js';
import { hashPassword } from '../src/utils/password.js';

export function startServer() {
  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/api`;
  return { server, base };
}

export async function api(base, method, path, { token, body, cookie } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  // Extract the ft_refresh cookie value from Set-Cookie, if present.
  const setCookie = res.headers.get('set-cookie');
  const refreshCookie = setCookie && /ft_refresh=([^;]+)/.exec(setCookie)?.[0];
  return { status: res.status, body: text ? JSON.parse(text) : null, refreshCookie };
}

// audit_log and ledger_entries are append-only (TRUNCATE is blocked by trigger). Tests run as a
// superuser and bypass triggers with session_replication_role=replica — the production app role is
// NOT a superuser and cannot do this.
export async function resetDb() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL session_replication_role = replica');
    await client.query(
      'TRUNCATE users, campaigns, documents, donations, milestones, milestone_votes, blockchain_records, audit_log, webhook_events, ledger_entries, idempotency_keys RESTART IDENTITY CASCADE',
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// Create a user of ANY role (admin/auditor can't self-register) and return a logged-in token.
export async function createUserAndLogin(base, { role, email, name = 'Test User' }) {
  const password = 'secret123';
  await createUser({ email, fullName: name, passwordHash: await hashPassword(password), role });
  const { body, refreshCookie } = await api(base, 'POST', '/auth/login', { body: { email, password } });
  return { token: body.accessToken, user: body.user, refreshCookie };
}

export { pool };
