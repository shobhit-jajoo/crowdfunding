// Shared test helpers: start the app on an ephemeral port, make JSON requests, reset tables.
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { createUser } from '../src/models/user.model.js';
import { hashPassword } from '../src/utils/password.js';
import { seal } from '../src/utils/secretBox.js';
import { generateSecret, hotp, base32Decode, timeStep } from '../src/utils/totp.js';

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
      'TRUNCATE users, campaigns, campaign_images, documents, donations, milestones, milestone_votes, blockchain_records, audit_log, webhook_events, ledger_entries, idempotency_keys, merkle_leaves, merkle_batches, audit_anchors, webauthn_credentials, webauthn_challenges, email_tokens RESTART IDENTITY CASCADE',
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

export const TEST_PASSWORD = 'Tr1cky-Kestrel-42';
export const PRIVILEGED = ['administrator', 'auditor'];

/** Enrol a TOTP secret directly (as if the user completed setup). Returns the base32 secret. */
export async function enrolMfa(userId) {
  const secret = generateSecret();
  await pool.query(
    'UPDATE users SET mfa_enabled = TRUE, mfa_secret_enc = $2, mfa_last_step = NULL WHERE id = $1',
    [userId, seal(secret, `mfa:${userId}`)],
  );
  return secret;
}

/** A valid TOTP code one step ahead (inside the ±1 window), so it never collides with the replay guard. */
export function nextCode(secret, ahead = 1) {
  return hotp(base32Decode(secret), timeStep() + ahead);
}

// Create a user of ANY role (admin/auditor can't self-register) and return a logged-in token.
// Privileged roles get MFA enrolled (it is mandatory for them) and sign in through the MFA step.
export async function createUserAndLogin(base, { role, email, name = 'Test User', mfa = PRIVILEGED.includes(role), verified = true }) {
  const password = TEST_PASSWORD;
  const user = await createUser({ email, fullName: name, passwordHash: await hashPassword(password), role });
  if (verified) await pool.query('UPDATE users SET email_verified_at = now() WHERE id = $1', [user.id]); // demo users have confirmed email
  const secret = mfa ? await enrolMfa(user.id) : null;
  let res = await api(base, 'POST', '/auth/login', { body: { email, password } });
  if (res.body?.mfa_required) {
    await pool.query('UPDATE users SET mfa_last_step = NULL WHERE id = $1', [user.id]);
    res = await api(base, 'POST', '/auth/login/mfa', { body: { mfa_token: res.body.mfa_token, code: nextCode(secret) } });
  }
  return { token: res.body.accessToken, user: res.body.user, refreshCookie: res.refreshCookie, secret };
}

export { pool };
