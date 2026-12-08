import './setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, resetDb, pool } from './helpers.js';

let server, base;
before(() => { ({ server, base } = startServer()); });
after(async () => { await new Promise((r) => server.close(r)); await pool.end(); });
beforeEach(resetDb);

const CRED = { full_name: 'Sess User', email: 'sess@example.com', password: 'Tr1cky-Kestrel-42' };
const login = () => api(base, 'POST', '/auth/login', { body: { email: CRED.email, password: CRED.password } });
const register = () => api(base, 'POST', '/auth/register', { body: CRED });

test('refresh rotates the token and the old refresh token is rejected (single-use)', async () => {
  const reg = await register();
  const first = reg.refreshCookie;
  const r1 = await api(base, 'POST', '/auth/refresh', { cookie: first });
  assert.equal(r1.status, 200);
  assert.ok(r1.body.accessToken);
  assert.ok(r1.refreshCookie && r1.refreshCookie !== first, 'a new, different refresh token is issued');
  // replay the old one -> rejected
  const replay = await api(base, 'POST', '/auth/refresh', { cookie: first });
  assert.equal(replay.status, 401);
});

test('a new login invalidates the previous session (single active session)', async () => {
  await register();
  const a = (await login()).refreshCookie;
  const b = (await login()).refreshCookie;
  assert.ok(a && b && a !== b);
  // old session's refresh token no longer works
  assert.equal((await api(base, 'POST', '/auth/refresh', { cookie: a })).status, 401);
  // newest one does
  assert.equal((await api(base, 'POST', '/auth/refresh', { cookie: b })).status, 200);
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM sessions');
  assert.equal(rows[0].n, 1, 'only one active session remains');
});

test('an idle session (last used beyond the idle window) cannot refresh', async () => {
  const reg = await register();
  // simulate 31 minutes of inactivity (idle window is 30 min)
  await pool.query("UPDATE sessions SET last_used_at = now() - interval '31 minutes'");
  const r = await api(base, 'POST', '/auth/refresh', { cookie: reg.refreshCookie });
  assert.equal(r.status, 401);
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM sessions');
  assert.equal(rows[0].n, 0, 'the idle session is removed');
});

test('logout ends the session', async () => {
  const reg = await register();
  assert.equal((await api(base, 'POST', '/auth/logout', { cookie: reg.refreshCookie })).status, 204);
  assert.equal((await api(base, 'POST', '/auth/refresh', { cookie: reg.refreshCookie })).status, 401);
});

test('refresh without a cookie is rejected', async () => {
  assert.equal((await api(base, 'POST', '/auth/refresh')).status, 401);
});
