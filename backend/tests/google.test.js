import './setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';

// Local stand-in for Google's securetoken JWKS, so we can mint real RS256 Firebase-style ID tokens.
const PROJECT = 'fundtrace-test-proj';
const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
const attacker = await generateKeyPair('RS256', { extractable: true });
const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
const jwksServer = http.createServer((_req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ keys: [jwk] })); });
await new Promise((r) => jwksServer.listen(0, '127.0.0.1', r));
process.env.FIREBASE_PROJECT_ID = PROJECT;
process.env.GOOGLE_JWKS_URL = `http://127.0.0.1:${jwksServer.address().port}/jwks`;

const { startServer, api, resetDb, createUserAndLogin, pool, TEST_PASSWORD, nextCode, enrolMfa } = await import('./helpers.js');

let server, base;
before(() => { ({ server, base } = startServer()); });
after(async () => { await new Promise((r) => server.close(r)); await new Promise((r) => jwksServer.close(r)); await pool.end(); });
beforeEach(resetDb);

const now = () => Math.floor(Date.now() / 1000);
async function idToken({ sub = 'g-uid-1', email = 'gina@gmail.com', verified = true, provider = 'google.com', aud = PROJECT,
  iss = `https://securetoken.google.com/${PROJECT}`, authTime = now() - 5, exp = now() + 3600, key = privateKey, kid = 'k1', name = 'Gina Gupta' } = {}) {
  return new SignJWT({ email, email_verified: verified, name, auth_time: authTime, firebase: { sign_in_provider: provider, identities: {} } })
    .setProtectedHeader({ alg: 'RS256', kid })
    .setIssuer(iss).setAudience(aud).setSubject(sub).setIssuedAt(now() - 5).setExpirationTime(exp)
    .sign(key);
}
const google = (body) => api(base, 'POST', '/auth/google', { body });

test('first Google sign-in creates a contributor (or creator) account; next time it logs in', async () => {
  const first = await google({ id_token: await idToken() });
  assert.equal(first.status, 201);
  assert.equal(first.body.user.role, 'contributor');
  assert.equal(first.body.user.email, 'gina@gmail.com');
  assert.equal(first.body.user.google_linked, true);
  assert.equal(first.body.user.has_password, false);
  assert.ok(first.body.accessToken && first.refreshCookie);
  const again = await google({ id_token: await idToken() });
  assert.equal(again.status, 200);
  assert.equal(again.body.user.id, first.body.user.id);

  const creator = await google({ id_token: await idToken({ sub: 'g-uid-2', email: 'cara@gmail.com' }), role: 'campaign_creator' });
  assert.equal(creator.body.user.role, 'campaign_creator');
  assert.equal((await google({ id_token: await idToken({ sub: 'g-uid-3', email: 'x@gmail.com' }), role: 'administrator' })).status, 400, 'no privileged self-signup');
});

test('forged / wrong-project / expired / non-Google / unverified tokens are rejected', async () => {
  const bad = [
    await idToken({ aud: 'some-other-project' }),
    await idToken({ iss: 'https://securetoken.google.com/some-other-project' }),
    await idToken({ exp: now() - 120 }),
    await idToken({ key: attacker.privateKey }),           // signed with a key Google never published
    await idToken({ provider: 'password' }),
    await idToken({ verified: false }),
  ];
  for (const t of bad) assert.equal((await google({ id_token: t })).status, 401);
  const [h, p] = (await idToken()).split('.');
  const none = `${Buffer.from(JSON.stringify({ alg: 'none', kid: 'k1' })).toString('base64url')}.${p}.${'x'.repeat(100)}`;
  assert.equal((await google({ id_token: none })).status, 401, 'alg=none');
  assert.ok(h);
  const { rows } = await pool.query('SELECT count(*)::int n FROM users');
  assert.equal(rows[0].n, 0, 'no account was created by any forged token');
});

test('an existing password account is NOT auto-merged (pre-hijack defence); owner links explicitly after step-up', async () => {
  const pw = await createUserAndLogin(base, { role: 'contributor', email: 'gina@gmail.com' });
  const blocked = await google({ id_token: await idToken() });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.details.code, 'ACCOUNT_EXISTS');

  const tok = await idToken();
  assert.equal((await api(base, 'POST', '/auth/google/link', { token: pw.token, body: { id_token: tok } })).status, 403, 'needs step-up');
  await api(base, 'POST', '/auth/reauth', { token: pw.token, body: { password: TEST_PASSWORD } });
  const linked = await api(base, 'POST', '/auth/google/link', { token: pw.token, body: { id_token: tok } });
  assert.equal(linked.status, 200);
  assert.equal(linked.body.user.google_linked, true);
  const viaGoogle = await google({ id_token: await idToken() });
  assert.equal(viaGoogle.status, 200);
  assert.equal(viaGoogle.body.user.id, pw.user.id);

  const other = await createUserAndLogin(base, { role: 'contributor', email: 'other@example.com' });
  await api(base, 'POST', '/auth/reauth', { token: other.token, body: { password: TEST_PASSWORD } });
  assert.equal((await api(base, 'POST', '/auth/google/link', { token: other.token, body: { id_token: await idToken() } })).status, 409, 'one Google identity, one account');
});

test('MFA still applies to Google sign-in', async () => {
  const g = await google({ id_token: await idToken() });
  const secret = await enrolMfa(g.body.user.id);
  const step1 = await google({ id_token: await idToken() });
  assert.equal(step1.body.mfa_required, true);
  assert.equal(step1.body.accessToken, undefined);
  const ok = await api(base, 'POST', '/auth/login/mfa', { body: { mfa_token: step1.body.mfa_token, code: nextCode(secret) } });
  assert.equal(ok.status, 200);
});

test('Google-only accounts: no password login; step-up needs a FRESH Google sign-in; unlink needs a password first', async () => {
  const g = await google({ id_token: await idToken() });
  const token = g.body.accessToken;
  assert.equal((await api(base, 'POST', '/auth/login', { body: { email: 'gina@gmail.com', password: 'anything-123' } })).status, 401);

  assert.equal((await api(base, 'POST', '/auth/reauth', { token, body: { google_id_token: await idToken({ authTime: now() - 3600 }) } })).status, 401, 'stale Google login');
  assert.equal((await api(base, 'POST', '/auth/reauth', { token, body: { google_id_token: await idToken({ sub: 'someone-else' }) } })).status, 401, 'different Google identity');
  assert.equal((await api(base, 'POST', '/auth/reauth', { token, body: { google_id_token: await idToken() } })).status, 200);

  assert.equal((await api(base, 'POST', '/auth/google/unlink', { token })).status, 409, 'would lock the user out');
  const setPw = await api(base, 'POST', '/auth/password', { token, body: { new_password: 'Fresh-Passw0rd-1' } });
  assert.equal(setPw.status, 200);
  const t2 = setPw.body.accessToken;
  await api(base, 'POST', '/auth/reauth', { token: t2, body: { password: 'Fresh-Passw0rd-1' } });
  const un = await api(base, 'POST', '/auth/google/unlink', { token: t2 });
  assert.equal(un.status, 200);
  assert.equal(un.body.user.google_linked, false);
  assert.equal((await google({ id_token: await idToken() })).status, 409, 'unlinked identity no longer signs in (email now belongs to a password account)');
});
