import './setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, resetDb, createUserAndLogin, pool, TEST_PASSWORD, nextCode } from './helpers.js';
import { hotp, totp, verifyTotp, base32Encode, base32Decode } from '../src/utils/totp.js';
import { seal, open } from '../src/utils/secretBox.js';
import { signMfaToken } from '../src/utils/jwt.js';

let server, base;
before(() => { ({ server, base } = startServer()); });
after(async () => { await new Promise((r) => server.close(r)); await pool.end(); });
beforeEach(resetDb);

const login = (email, password = TEST_PASSWORD) => api(base, 'POST', '/auth/login', { body: { email, password } });

// ------------------------------------------------------------------ crypto primitives

test('TOTP matches the RFC 6238 SHA-1 test vectors', () => {
  const secret = base32Encode(Buffer.from('12345678901234567890'));
  const vectors = [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037']];
  for (const [t, expected] of vectors) {
    assert.equal(hotp(base32Decode(secret), Math.floor(t / 30), 8), expected, `t=${t}`);
  }
  assert.equal(totp(secret, 59_000), '287082');
  assert.equal(verifyTotp(secret, '287082', { nowMs: 59_000 }), 1);
  assert.equal(verifyTotp(secret, '000000', { nowMs: 59_000 }), null);
  assert.equal(verifyTotp(secret, 'abc', { nowMs: 59_000 }), null);
});

test('AES-256-GCM secret box detects tampering and wrong context', () => {
  const sealed = seal('JBSWY3DPEHPK3PXP', 'mfa:u1');
  assert.equal(open(sealed, 'mfa:u1'), 'JBSWY3DPEHPK3PXP');
  assert.throws(() => open(sealed, 'mfa:u2'), 'bound to its user');
  const parts = sealed.split(':');
  parts[3] = Buffer.from('tampered').toString('base64url');
  assert.throws(() => open(parts.join(':'), 'mfa:u1'));
});

// ------------------------------------------------------------------ password policy + lockout

test('weak, common, over-long (bcrypt 72-byte) and email-derived passwords are rejected', async () => {
  const reg = (password, email = 'p@example.com') => api(base, 'POST', '/auth/register', { body: { full_name: 'Pat', email, password } });
  assert.equal((await reg('short1')).status, 400);
  assert.equal((await reg('password123')).status, 400);
  assert.equal((await reg(`${'a'.repeat(72)}1`)).status, 400);
  assert.equal((await reg('kavya2024secure', 'kavya@example.com')).status, 400);
  assert.equal((await reg('Tr1cky-Kestrel-42')).status, 201);
});

test('repeated failures lock the account (even the right password is refused while locked)', async () => {
  const u = await createUserAndLogin(base, { role: 'contributor', email: 'lock@example.com' });
  for (let i = 0; i < 4; i++) assert.equal((await login('lock@example.com', 'Wrong-pass-123')).status, 401);
  const fifth = await login('lock@example.com', 'Wrong-pass-123');
  assert.equal(fifth.status, 429);
  assert.equal(fifth.body.details.code, 'ACCOUNT_LOCKED');
  assert.equal((await login('lock@example.com')).status, 429, 'correct password still refused while locked');
  const { rows } = await pool.query("SELECT count(*)::int n FROM audit_log WHERE action='auth.lockout' AND actor_id=$1", [u.user.id]);
  assert.equal(rows[0].n, 1, 'lockout is audited');
  await pool.query('UPDATE users SET locked_until = now() - interval \'1 second\' WHERE id=$1', [u.user.id]);
  assert.equal((await login('lock@example.com')).status, 200, 'works again after the lock expires');
});

// ------------------------------------------------------------------ MFA

test('MFA enrolment → login requires a code; codes cannot be replayed; recovery codes are single-use', async () => {
  const u = await createUserAndLogin(base, { role: 'contributor', email: 'mfa@example.com' });
  const setup = await api(base, 'POST', '/auth/mfa/setup', { token: u.token });
  assert.equal(setup.status, 200);
  assert.match(setup.body.otpauth_uri, /^otpauth:\/\/totp\/FundTrace/);
  const { rows: [row] } = await pool.query('SELECT mfa_pending_enc FROM users WHERE id=$1', [u.user.id]);
  assert.ok(!row.mfa_pending_enc.includes(setup.body.secret), 'secret is encrypted at rest');
  assert.equal((await api(base, 'POST', '/auth/mfa/enable', { token: u.token, body: { code: '000000' } })).status, 400);
  const enable = await api(base, 'POST', '/auth/mfa/enable', { token: u.token, body: { code: totp(setup.body.secret) } });
  assert.equal(enable.status, 200);
  assert.equal(enable.body.recovery_codes.length, 10);

  const step1 = await login('mfa@example.com');
  assert.equal(step1.body.mfa_required, true);
  assert.equal(step1.body.accessToken, undefined, 'no session before the second factor');
  assert.ok(!step1.refreshCookie, 'no refresh cookie before the second factor');

  const code = nextCode(setup.body.secret);
  const ok = await api(base, 'POST', '/auth/login/mfa', { body: { mfa_token: step1.body.mfa_token, code } });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.accessToken);
  const replay = await api(base, 'POST', '/auth/login/mfa', { body: { mfa_token: (await login('mfa@example.com')).body.mfa_token, code } });
  assert.equal(replay.status, 401, 'the same TOTP code cannot be used twice');

  const rc = enable.body.recovery_codes[0];
  const viaRecovery = await api(base, 'POST', '/auth/login/mfa', { body: { mfa_token: (await login('mfa@example.com')).body.mfa_token, recovery_code: rc } });
  assert.equal(viaRecovery.status, 200);
  const again = await api(base, 'POST', '/auth/login/mfa', { body: { mfa_token: (await login('mfa@example.com')).body.mfa_token, recovery_code: rc } });
  assert.equal(again.status, 401, 'recovery codes are one-time');
});

test('an MFA challenge token cannot be used as an access token (token-type confusion)', async () => {
  const u = await createUserAndLogin(base, { role: 'contributor', email: 'conf@example.com' });
  assert.equal((await api(base, 'GET', '/auth/me', { token: signMfaToken(u.user.id) })).status, 401);
});

test('privileged roles must have MFA before using privileged routes', async () => {
  const admin = await createUserAndLogin(base, { role: 'administrator', email: 'nomfa-admin@example.com', mfa: false });
  const r = await api(base, 'GET', '/campaigns/pending', { token: admin.token });
  assert.equal(r.status, 403);
  assert.equal(r.body.details.code, 'MFA_SETUP_REQUIRED');
  assert.equal((await api(base, 'POST', '/auth/mfa/setup', { token: admin.token })).status, 200, 'but can still enrol');
  const withMfa = await createUserAndLogin(base, { role: 'administrator', email: 'mfa-admin@example.com' });
  assert.equal((await api(base, 'GET', '/campaigns/pending', { token: withMfa.token })).status, 200);
});

// ------------------------------------------------------------------ sessions + step-up

test('access tokens die with their session (logout is immediate, not after 15 min)', async () => {
  const u = await createUserAndLogin(base, { role: 'contributor', email: 'live@example.com' });
  assert.equal((await api(base, 'GET', '/auth/me', { token: u.token })).status, 200);
  await api(base, 'POST', '/auth/logout', { cookie: u.refreshCookie });
  assert.equal((await api(base, 'GET', '/auth/me', { token: u.token })).status, 401);
});

test('high-risk changes need recent re-auth; password change revokes every session', async () => {
  const u = await createUserAndLogin(base, { role: 'contributor', email: 'step@example.com' });
  const other = await createUserAndLogin(base, { role: 'contributor', email: 'step2@example.com' }); // unrelated user
  const NEW = 'Brand-New-Pass-77';
  const blocked = await api(base, 'POST', '/auth/password', { token: u.token, body: { new_password: NEW } });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.details.code, 'REAUTH_REQUIRED');
  assert.equal((await api(base, 'POST', '/auth/reauth', { token: u.token, body: { password: 'nope-nope-1' } })).status, 401);
  assert.equal((await api(base, 'POST', '/auth/reauth', { token: u.token, body: { password: TEST_PASSWORD } })).status, 200);

  const changed = await api(base, 'POST', '/auth/password', { token: u.token, body: { new_password: NEW } });
  assert.equal(changed.status, 200);
  assert.ok(changed.body.accessToken, 'a fresh session is issued for this device');
  assert.equal((await api(base, 'GET', '/auth/me', { token: u.token })).status, 401, 'old access token revoked');
  assert.equal((await api(base, 'POST', '/auth/refresh', { cookie: u.refreshCookie })).status, 401, 'old refresh revoked');
  assert.equal((await api(base, 'GET', '/auth/me', { token: changed.body.accessToken })).status, 200);
  assert.equal((await api(base, 'GET', '/auth/me', { token: other.token })).status, 200, 'other users unaffected');
  assert.equal((await login('step@example.com', NEW)).status, 200);
});

test('privileged users cannot switch MFA off', async () => {
  const admin = await createUserAndLogin(base, { role: 'administrator', email: 'keep@example.com' });
  await api(base, 'POST', '/auth/reauth', { token: admin.token, body: { password: TEST_PASSWORD, code: nextCode(admin.secret) } });
  assert.equal((await api(base, 'POST', '/auth/mfa/disable', { token: admin.token })).status, 403);
});

test('cookie endpoints reject cross-site browser requests (CSRF)', async () => {
  const u = await createUserAndLogin(base, { role: 'contributor', email: 'csrf@example.com' });
  const evil = await fetch(`${base}/auth/refresh`, { method: 'POST', headers: { Cookie: u.refreshCookie, Origin: 'https://evil.example' } });
  assert.equal(evil.status, 403);
  const site = await fetch(`${base}/auth/logout`, { method: 'POST', headers: { Cookie: u.refreshCookie, 'Sec-Fetch-Site': 'cross-site' } });
  assert.equal(site.status, 403);
  assert.equal((await api(base, 'GET', '/auth/me', { token: u.token })).status, 200, 'session survived the CSRF attempt');
});

// ------------------------------------------------------------------ audit trail

test('audit log is hash-chained and append-only', async () => {
  await createUserAndLogin(base, { role: 'contributor', email: 'aud@example.com' });
  await login('aud@example.com', 'Wrong-pass-123');
  const { rows } = await pool.query('SELECT action, metadata FROM audit_log ORDER BY seq');
  assert.ok(rows.some((r) => r.action === 'auth.login'));
  assert.ok(rows.some((r) => r.action === 'auth.login_failed'));
  assert.ok(!JSON.stringify(rows).includes('Wrong-pass-123'), 'no secrets in the audit log');
  await assert.rejects(pool.query("UPDATE audit_log SET action='x'"), /append-only/);
  await assert.rejects(pool.query('DELETE FROM audit_log'), /append-only/);
  const { verifyChain } = await import('../src/services/audit.service.js');
  assert.equal((await verifyChain()).ok, true);
});

test('security headers: HSTS, CSP, nosniff, no-store on API responses, no x-powered-by', async () => {
  const res = await fetch(`${base}/healthz`);
  assert.match(res.headers.get('strict-transport-security'), /max-age=31536000; includeSubDomains; preload/);
  assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.match(res.headers.get('permissions-policy'), /camera=\(\)/);
});

test('oversized JSON bodies are refused', async () => {
  const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(200 * 1024) }) });
  assert.equal(r.status, 413);
});

test('malformed JSON is a 400, not a 500', async () => {
  const r = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email":' });
  assert.equal(r.status, 400);
});
