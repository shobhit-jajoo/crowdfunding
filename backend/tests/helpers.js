// Shared test helpers: start the app on an ephemeral port, make JSON requests, reset tables.
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';

export function startServer() {
  const app = createApp();
  const server = app.listen(0);
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/api`;
  return { server, base };
}

export async function api(base, method, path, { token, body } = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

export async function resetDb() {
  await pool.query(
    'TRUNCATE users, campaigns, documents, donations, milestones, milestone_votes, blockchain_records, audit_log RESTART IDENTITY CASCADE',
  );
}

export { pool };
