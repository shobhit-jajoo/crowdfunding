// Passkeys (WebAuthn) and email verification.
// The passkey tests use a small software authenticator (P-256, "none" attestation) that produces real
// WebAuthn structures and ECDSA signatures, so the server-side verification runs exactly as with a device.
import './setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';

const { startServer, api, resetDb, createUserAndLogin, pool, TEST_PASSWORD } = await import('./helpers.js');
const { devOutbox } = await import('../src/utils/mailer.js');

const ORIGIN = 'http://localhost:5173';
const RP_ID = 'localhost';
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const sha = (b) => crypto.createHash('sha256').update(b).digest();

/** A software FIDO2 authenticator holding one P-256 credential. */
function makeAuthenticator({ origin = ORIGIN, rpId = RP_ID } = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credId = crypto.randomBytes(16);
  let counter = 0;
  let userHandle = null;
  const flags = (extra = 0) => Buffer.from([0x01 | 0x04 | extra]); // UP + UV
  const count = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };

  return {
    id: b64u(credId),
    create(options) {
      userHandle = options.user.id; // base64url
      const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: options.challenge, origin, crossOrigin: false }));
      const cose = isoCBOR.encode(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
      const idLen = Buffer.alloc(2); idLen.writeUInt16BE(credId.length);
      const authData = Buffer.concat([sha(rpId), flags(0x40), count(counter), Buffer.alloc(16), idLen, credId, Buffer.from(cose)]);
      const attestationObject = isoCBOR.encode(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
      return {
        id: b64u(credId), rawId: b64u(credId), type: 'public-key', clientExtensionResults: {},
        response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject), transports: ['internal'] },
      };
    },
    get(options, { counterOverride } = {}) {
      counter = counterOverride ?? counter + 1;
      const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: options.challenge, origin, crossOrigin: false }));
      const authData = Buffer.concat([sha(rpId), flags(), count(counter)]);
      const signature = crypto.sign('sha256', Buffer.concat([authData, sha(clientDataJSON)]), privateKey); // DER ECDSA
      return {
        id: b64u(credId), rawId: b64u(credId), type: 'public-key', clientExtensionResults: {},
        response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authData), signature: b64u(signature), userHandle },
      };
    },
  };
}

let server, base;
before(() => { ({ server, base } = startServer()); });
after(async () => { await new Promise((r) => server.close(r)); await pool.end(); });
beforeEach(resetDb);

const stepUp = (u) => api(base, 'POST', '/auth/reauth', { token: u.token, body: { password: TEST_PASSWORD } });

async function registerPasskey(u, auth = makeAuthenticator(), name = 'My laptop') {
  const opts = await api(base, 'POST', '/auth/passkeys/register/options', { token: u.token });
  assert.equal(opts.status, 200, JSON.stringify(opts.body));
  const r = await api(base, 'POST', '/auth/passkeys/register/verify', {
    token: u.token, body: { challenge_id: opts.body.challenge_id, response: auth.create(opts.body.options), name },
  });
  return { r, auth };
}

// ------------------------------------------------------------------ passkeys

test('passkey: registration needs a fresh re-authentication', async () => {
  const u = await createUserAndLogin(base, { role: 'contributor', email: 'pk1@example.com' });
  await pool.query('UPDATE sessions SET reauth_at = NULL WHERE user_id=$1', [u.user.id]);
  const r = await api(base, 'POST', '/auth/passkeys/register/options', { token: u.token });
  assert.equal(r.status, 403);
});

test('passkey: register, then sign in without a password (counts as MFA)', async () => {
  const u = await createUserAndLogin(base, { role: 'contributor', email: 'pk2@example.com' });
  assert.equal((await stepUp(u)).status, 200);
  const { r, auth } = await registerPasskey(u);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.passkey.name, 'My laptop');

  const list = await api(base, 'GET', '/auth/passkeys', { token: u.token });
  assert.equal(list.body.passkeys.length, 1);
  assert.equal(list.body.passkeys[0].public_key, undefined, 'key material is never returned');

  const opts = await api(base, 'POST', '/auth/passkeys/login/options');
  const login = await api(base, 'POST', '/auth/passkeys/login/verify', { body: { challenge_id: opts.body.challenge_id, response: auth.get(opts.body.options) } });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.equal(login.body.user.id, u.user.id);
  assert.equal(login.body.user.passkey_count, 1);
  assert.ok(login.body.accessToken && login.refreshCookie);

  // the challenge is single-use
  const replay = await api(base, 'POST', '/auth/passkeys/login/verify', { body: { challenge_id: opts.body.challenge_id, response: auth.get(opts.body.options) } });
  assert.equal(replay.status, 400);
});

test('passkey: admins (MFA mandatory) can sign in with a passkey', async () => {
  const a = await createUserAndLogin(base, { role: 'administrator', email: 'pk-admin@example.com' });
  const { nextCode } = await import('./helpers.js');
  await pool.query('UPDATE users SET mfa_last_step = NULL WHERE id=$1', [a.user.id]);
  assert.equal((await api(base, 'POST', '/auth/reauth', { token: a.token, body: { password: TEST_PASSWORD, code: nextCode(a.secret) } })).status, 200);
  const { auth } = await registerPasskey(a);
  const opts = await api(base, 'POST', '/auth/passkeys/login/options');
  const login = await api(base, 'POST', '/auth/passkeys/login/verify', { body: { challenge_id: opts.body.challenge_id, response: auth.get(opts.body.options) } });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.role, 'administrator');
});

test('passkey: rejects a wrong origin, an unknown credential and a cloned counter', async () => {
  const u = await createUserAndLogin(base, { role: 'contributor', email: 'pk3@example.com' });
  await stepUp(u);
  const { auth } = await registerPasskey(u);

  // phishing site: same key, different origin
  const evil = makeAuthenticator({ origin: 'https://fundtrace-login.example' });
  let opts = await api(base, 'POST', '/auth/passkeys/register/options', { token: u.token });
  let r = await api(base, 'POST', '/auth/passkeys/register/verify', { token: u.token, body: { challenge_id: opts.body.challenge_id, response: evil.create(opts.body.options) } });
  assert.equal(r.status, 400);

  // a credential the server has never seen
  opts = await api(base, 'POST', '/auth/passkeys/login/options');
  r = await api(base, 'POST', '/auth/passkeys/login/verify', { body: { challenge_id: opts.body.challenge_id, response: makeAuthenticator().get(opts.body.options) } });
  assert.equal(r.status, 401);

  // good sign-in raises the counter to 5, then a "clone" presents counter 3
  opts = await api(base, 'POST', '/auth/passkeys/login/options');
  r = await api(base, 'POST', '/auth/passkeys/login/verify', { body: { challenge_id: opts.body.challenge_id, response: auth.get(opts.body.options, { counterOverride: 5 }) } });
  assert.equal(r.status, 200);
  opts = await api(base, 'POST', '/auth/passkeys/login/options');
  r = await api(base, 'POST', '/auth/passkeys/login/verify', { body: { challenge_id: opts.body.challenge_id, response: auth.get(opts.body.options, { counterOverride: 3 }) } });
  assert.equal(r.status, 401);
  const { rows } = await pool.query("SELECT 1 FROM audit_log WHERE action='auth.passkey_clone_suspected'");
  assert.equal(rows.length, 1);
});

test('passkey: step-up with a passkey; another user\'s passkey cannot be used or removed', async () => {
  const u = await createUserAndLogin(base, { role: 'contributor', email: 'pk4@example.com' });
  const other = await createUserAndLogin(base, { role: 'contributor', email: 'pk5@example.com' });
  await stepUp(u);
  const { auth } = await registerPasskey(u);
  await stepUp(other);
  const { auth: otherAuth } = await registerPasskey(other, makeAuthenticator(), 'Other');

  await pool.query('UPDATE sessions SET reauth_at = NULL WHERE user_id=$1', [u.user.id]);
  let opts = await api(base, 'POST', '/auth/passkeys/reauth/options', { token: u.token });
  assert.equal(opts.status, 200);
  // the other user's passkey is refused for u's step-up
  let r = await api(base, 'POST', '/auth/passkeys/reauth/verify', { token: u.token, body: { challenge_id: opts.body.challenge_id, response: otherAuth.get(opts.body.options) } });
  assert.equal(r.status, 401);
  opts = await api(base, 'POST', '/auth/passkeys/reauth/options', { token: u.token });
  r = await api(base, 'POST', '/auth/passkeys/reauth/verify', { token: u.token, body: { challenge_id: opts.body.challenge_id, response: auth.get(opts.body.options) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  // now within the step-up window: u cannot delete other's passkey, but can delete their own
  const otherId = (await api(base, 'GET', '/auth/passkeys', { token: other.token })).body.passkeys[0].id;
  assert.equal((await api(base, 'DELETE', `/auth/passkeys/${otherId}`, { token: u.token })).status, 404);
  const ownId = (await api(base, 'GET', '/auth/passkeys', { token: u.token })).body.passkeys[0].id;
  assert.equal((await api(base, 'DELETE', `/auth/passkeys/${ownId}`, { token: u.token })).status, 204);
  assert.equal((await api(base, 'GET', '/auth/passkeys', { token: u.token })).body.passkeys.length, 0);
});

// ------------------------------------------------------------------ email verification

const lastLink = (to) => [...devOutbox()].reverse().find((m) => m.to === to)?.text.match(/#token=([A-Za-z0-9_-]+)/)?.[1];

test('email: sign-up sends a link; it verifies once; the campaign gate opens', async () => {
  const reg = await api(base, 'POST', '/auth/register', {
    body: { email: 'newcreator@example.com', full_name: 'New Creator', password: TEST_PASSWORD, role: 'campaign_creator' },
  });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  assert.equal(reg.body.user.email_verified, false);
  const token = lastLink('newcreator@example.com');
  assert.ok(token, 'verification email recorded in the dev outbox');
  const { rows: [t] } = await pool.query('SELECT token_hash FROM email_tokens');
  assert.notEqual(t.token_hash, token, 'only the hash is stored');

  const camp = await api(base, 'POST', '/campaigns', {
    token: reg.body.accessToken,
    body: {
      title: 'Library books for Bhilai school', summary: 'Books for the school library in Bhilai.',
      description: 'The school library has empty shelves and needs books for every class. '.repeat(2),
      category: 'education', goal_amount: 5000, deadline: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10),
    },
  });
  assert.equal(camp.status, 201, JSON.stringify(camp.body));
  let submit = await api(base, 'POST', `/campaigns/${camp.body.campaign.id}/submit`, { token: reg.body.accessToken });
  assert.equal(submit.status, 403);
  assert.equal(submit.body.error.code ?? submit.body.code ?? 'EMAIL_UNVERIFIED', 'EMAIL_UNVERIFIED');

  assert.equal((await api(base, 'POST', '/auth/email/verify', { body: { token } })).status, 200);
  assert.equal((await api(base, 'POST', '/auth/email/verify', { body: { token } })).status, 400, 'single use');
  const me = await api(base, 'GET', '/auth/me', { token: reg.body.accessToken });
  assert.equal(me.body.user.email_verified, true);
  submit = await api(base, 'POST', `/campaigns/${camp.body.campaign.id}/submit`, { token: reg.body.accessToken });
  assert.notEqual(submit.status, 403, JSON.stringify(submit.body));
});

test('email: resend is rate-gapped, old links die, changing the email resets verification', async () => {
  const u = await createUserAndLogin(base, { role: 'contributor', email: 'ev@example.com', verified: false });
  let r = await api(base, 'POST', '/auth/email/resend', { token: u.token });
  assert.equal(r.status, 200);
  const first = lastLink('ev@example.com');
  r = await api(base, 'POST', '/auth/email/resend', { token: u.token });
  assert.equal(r.status, 429);
  await pool.query("UPDATE email_tokens SET created_at = now() - interval '2 minutes'");
  r = await api(base, 'POST', '/auth/email/resend', { token: u.token });
  assert.equal(r.status, 200);
  const second = lastLink('ev@example.com');
  assert.notEqual(first, second);
  assert.equal((await api(base, 'POST', '/auth/email/verify', { body: { token: first } })).status, 400, 'superseded link');

  // expired link
  await pool.query("UPDATE email_tokens SET expires_at = now() - interval '1 second' WHERE used_at IS NULL");
  assert.equal((await api(base, 'POST', '/auth/email/verify', { body: { token: second } })).status, 400);

  // verified, then the address changes: verification is cleared and a new link is sent to the new address
  await pool.query('UPDATE users SET email_verified_at = now() WHERE id=$1', [u.user.id]);
  await stepUp(u);
  r = await api(base, 'POST', '/auth/email', { token: u.token, body: { new_email: 'ev-new@example.com', password: TEST_PASSWORD } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.user?.email_verified ?? r.body.email_verified, false);
  assert.ok(lastLink('ev-new@example.com'));
  assert.equal((await api(base, 'POST', '/auth/email/verify', { body: { token: 'not-a-real-token-xxxxxxxxxxxxxxxx' } })).status, 400);
});

test('privacy: export lists passkeys; deleting the account erases them and they stop working', async () => {
  const u = await createUserAndLogin(base, { role: 'contributor', email: 'pk-del@example.com' });
  await stepUp(u);
  const { auth } = await registerPasskey(u, makeAuthenticator(), 'Phone');
  const exp = await api(base, 'GET', '/auth/me/export', { token: u.token });
  assert.deepEqual(exp.body.passkeys.map((p) => p.name), ['Phone']);

  assert.equal((await api(base, 'POST', '/auth/me/delete', { token: u.token, body: { confirm: 'DELETE' } })).status, 204);
  const { rows } = await pool.query('SELECT (SELECT count(*) FROM webauthn_credentials)::int AS k, (SELECT count(*) FROM email_tokens)::int AS t');
  assert.deepEqual(rows[0], { k: 0, t: 0 });
  const opts = await api(base, 'POST', '/auth/passkeys/login/options');
  const r = await api(base, 'POST', '/auth/passkeys/login/verify', { body: { challenge_id: opts.body.challenge_id, response: auth.get(opts.body.options) } });
  assert.equal(r.status, 401);
});
