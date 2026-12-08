import './setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, resetDb, pool } from './helpers.js';

let server, base;
before(() => { ({ server, base } = startServer()); });
after(async () => { await new Promise((r) => server.close(r)); await pool.end(); });
beforeEach(resetDb);

const CRED = { full_name: 'Asha Verma', email: 'asha@example.com', password: 'Tr1cky-Kestrel-42' };

test('register creates a contributor and returns a token (no password leaked)', async () => {
  const { status, body, refreshCookie } = await api(base, 'POST', '/auth/register', { body: CRED });
  assert.equal(status, 201);
  assert.equal(body.user.role, 'contributor');
  assert.equal(body.user.email, 'asha@example.com');
  assert.ok(body.accessToken);
  assert.ok(refreshCookie, 'a refresh cookie is set');
  assert.equal(body.user.password_hash, undefined);
});

test('password is stored as a bcrypt hash, not plaintext', async () => {
  await api(base, 'POST', '/auth/register', { body: CRED });
  const { rows } = await pool.query('SELECT password_hash FROM users WHERE email=$1', [CRED.email]);
  assert.match(rows[0].password_hash, /^\$2[aby]\$\d{2}\$/);
  assert.notEqual(rows[0].password_hash, CRED.password);
});

test('duplicate email is rejected with 409', async () => {
  await api(base, 'POST', '/auth/register', { body: CRED });
  const { status } = await api(base, 'POST', '/auth/register', { body: CRED });
  assert.equal(status, 409);
});

test('weak password fails validation with 400', async () => {
  const { status, body } = await api(base, 'POST', '/auth/register', {
    body: { ...CRED, password: 'short' },
  });
  assert.equal(status, 400);
  assert.ok(body.details.password);
});

test('cannot self-register as administrator', async () => {
  const { status } = await api(base, 'POST', '/auth/register', {
    body: { ...CRED, role: 'administrator' },
  });
  assert.equal(status, 400);
});

test('login succeeds with correct credentials', async () => {
  await api(base, 'POST', '/auth/register', { body: CRED });
  const { status, body } = await api(base, 'POST', '/auth/login', {
    body: { email: CRED.email, password: CRED.password },
  });
  assert.equal(status, 200);
  assert.ok(body.accessToken);
});

test('login fails with wrong password (generic 401)', async () => {
  await api(base, 'POST', '/auth/register', { body: CRED });
  const { status, body } = await api(base, 'POST', '/auth/login', {
    body: { email: CRED.email, password: 'wrongpass9' },
  });
  assert.equal(status, 401);
  assert.equal(body.error, 'Invalid email or password');
});

test('login with unknown email gives the same generic 401 (no user enumeration)', async () => {
  const { status, body } = await api(base, 'POST', '/auth/login', {
    body: { email: 'nobody@example.com', password: 'Tr1cky-Kestrel-42' },
  });
  assert.equal(status, 401);
  assert.equal(body.error, 'Invalid email or password');
});

test('/me requires a valid token', async () => {
  const noTok = await api(base, 'GET', '/auth/me');
  assert.equal(noTok.status, 401);
  const bad = await api(base, 'GET', '/auth/me', { token: 'garbage' });
  assert.equal(bad.status, 401);
});

test('/me returns the current user with a valid token', async () => {
  const reg = await api(base, 'POST', '/auth/register', { body: CRED });
  const { status, body } = await api(base, 'GET', '/auth/me', { token: reg.body.accessToken });
  assert.equal(status, 200);
  assert.equal(body.user.email, CRED.email);
});
