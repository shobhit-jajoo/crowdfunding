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

export async function resetDb() {
  await pool.query(
    'TRUNCATE users, campaigns, documents, donations, milestones, milestone_votes, blockchain_records, audit_log RESTART IDENTITY CASCADE',
  );
}

// Create a user of ANY role (admin/auditor can't self-register) and return a logged-in token.
export async function createUserAndLogin(base, { role, email, name = 'Test User' }) {
  const password = 'secret123';
  await createUser({ email, fullName: name, passwordHash: await hashPassword(password), role });
  const { body, refreshCookie } = await api(base, 'POST', '/auth/login', { body: { email, password } });
  return { token: body.accessToken, user: body.user, refreshCookie };
}

export { pool };
