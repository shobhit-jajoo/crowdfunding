// Passkeys (WebAuthn, FIDO2). Phishing-resistant sign-in: the browser only releases a signature for THIS
// site's RP ID, and the private key never leaves the user's device (or their synced password manager).
//
//   - userVerification is REQUIRED (fingerprint / face / device PIN), so a passkey proves possession AND
//     a second factor; a passkey sign-in therefore satisfies MFA and step-up re-authentication.
//   - challenges are created and stored server-side, single-use, 5-minute expiry, bound to a purpose (and
//     to the user for registration / re-auth);
//   - signature counters are checked (a counter that goes backwards indicates a cloned authenticator);
//   - the credential's user handle must match its owner;
//   - adding or removing a passkey requires a fresh re-authentication (route).
import {
  generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { query } from '../db/pool.js';
import { ApiError } from '../utils/ApiError.js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import * as userModel from '../models/user.model.js';
import * as sessionModel from '../models/session.model.js';
import * as audit from './audit.service.js';
import { issueSession, isLocked, lockedError } from './auth.service.js';

const MAX_PASSKEYS = 10;
const CHALLENGE_TTL_SECONDS = 300;
const rp = () => config.webauthn;

async function storeChallenge(purpose, challenge, userId = null) {
  // housekeeping: drop expired challenges
  await query("DELETE FROM webauthn_challenges WHERE expires_at < now() - interval '1 hour'");
  const { rows: [c] } = await query(
    `INSERT INTO webauthn_challenges (user_id, purpose, challenge, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(secs => $4)) RETURNING id`,
    [userId, purpose, challenge, CHALLENGE_TTL_SECONDS],
  );
  return c.id;
}

/** Atomically consume a challenge (single use). */
async function takeChallenge(id, purpose, userId = null) {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw ApiError.badRequest('Passkey request expired, please try again');
  const { rows: [c] } = await query(
    `UPDATE webauthn_challenges SET used_at = now()
     WHERE id=$1 AND purpose=$2 AND used_at IS NULL AND expires_at > now() AND user_id IS NOT DISTINCT FROM $3
     RETURNING challenge`,
    [id, purpose, userId],
  );
  if (!c) throw ApiError.badRequest('Passkey request expired, please try again');
  return c.challenge;
}

const view = (r) => ({
  id: r.id, name: r.name, created_at: r.created_at, last_used_at: r.last_used_at,
  synced: r.device_type === 'multiDevice', backed_up: r.backed_up,
});

export async function list(user) {
  const { rows } = await query('SELECT * FROM webauthn_credentials WHERE user_id=$1 ORDER BY created_at', [user.id]);
  return rows.map(view);
}

// ------------------------------------------------------------------ registration (signed in + step-up)

export async function registrationOptions(user) {
  const { rows: existing } = await query('SELECT credential_id, transports FROM webauthn_credentials WHERE user_id=$1', [user.id]);
  if (existing.length >= MAX_PASSKEYS) throw ApiError.conflict(`You can register at most ${MAX_PASSKEYS} passkeys`);
  const options = await generateRegistrationOptions({
    rpName: rp().rpName,
    rpID: rp().rpId,
    userName: user.email,
    userDisplayName: user.full_name,
    userID: new TextEncoder().encode(user.id),
    attestationType: 'none',
    excludeCredentials: existing.map((c) => ({ id: c.credential_id, transports: c.transports })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  const challengeId = await storeChallenge('register', options.challenge, user.id);
  return { challenge_id: challengeId, options };
}

export async function register(user, { challenge_id, response, name }, ctx = {}) {
  const expectedChallenge = await takeChallenge(challenge_id, 'register', user.id);
  let result;
  try {
    result = await verifyRegistrationResponse({
      response, expectedChallenge, expectedOrigin: rp().origins, expectedRPID: rp().rpId, requireUserVerification: true,
    });
  } catch (e) {
    logger.warn(`passkey registration rejected for ${user.id}: ${e.message}`);
    throw ApiError.badRequest('This passkey could not be verified');
  }
  if (!result.verified) throw ApiError.badRequest('This passkey could not be verified');
  const { credential, credentialDeviceType, credentialBackedUp, aaguid } = result.registrationInfo;
  try {
    const { rows: [row] } = await query(
      `INSERT INTO webauthn_credentials (user_id, credential_id, public_key, counter, transports, device_type, backed_up, aaguid, name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [user.id, credential.id, Buffer.from(credential.publicKey), credential.counter, credential.transports || [],
        credentialDeviceType, credentialBackedUp, aaguid, name],
    );
    await audit.record('auth.passkey_added', { actorId: user.id, entityType: 'user', entityId: user.id, metadata: { passkeyId: row.id, synced: credentialDeviceType === 'multiDevice' }, ip: ctx.ip });
    return view(row);
  } catch (e) {
    if (e.code === '23505') throw ApiError.conflict('This passkey is already registered');
    throw e;
  }
}

export async function remove(user, passkeyId, ctx = {}) {
  const { rowCount } = await query('DELETE FROM webauthn_credentials WHERE id=$1 AND user_id=$2', [passkeyId, user.id]);
  if (!rowCount) throw ApiError.notFound('Passkey not found');
  await audit.record('auth.passkey_removed', { actorId: user.id, entityType: 'user', entityId: user.id, metadata: { passkeyId }, ip: ctx.ip });
}

// ------------------------------------------------------------------ assertion (sign-in and step-up)

async function cloneSuspected(cred, ctx) {
  await audit.record('auth.passkey_clone_suspected', { actorId: cred.user_id, entityType: 'user', entityId: cred.user_id, metadata: { passkeyId: cred.id }, ip: ctx.ip });
  audit.alert('auth.passkey_clone_suspected', { userId: cred.user_id, passkeyId: cred.id });
}

async function verifyAssertion({ response, expectedChallenge, expectUserId = null }, ctx) {
  const credentialId = typeof response?.id === 'string' ? response.id : '';
  const { rows: [cred] } = await query('SELECT * FROM webauthn_credentials WHERE credential_id=$1', [credentialId]);
  const fail = ApiError.unauthorized('Passkey sign-in failed');
  if (!cred) throw fail;
  if (expectUserId && cred.user_id !== expectUserId) throw fail;
  // the authenticator's user handle (set at registration) must name the credential's owner
  const handle = response?.response?.userHandle;
  if (handle && Buffer.from(handle, 'base64url').toString() !== cred.user_id) throw fail;

  let result;
  try {
    result = await verifyAuthenticationResponse({
      response, expectedChallenge, expectedOrigin: rp().origins, expectedRPID: rp().rpId, requireUserVerification: true,
      credential: { id: cred.credential_id, publicKey: new Uint8Array(cred.public_key), counter: Number(cred.counter), transports: cred.transports },
    });
  } catch (e) {
    logger.warn(`passkey assertion rejected: ${e.message}`);
    if (/counter/i.test(e.message)) await cloneSuspected(cred, ctx); // the library caught a counter that went backwards
    else await audit.record('auth.passkey_failed', { actorId: cred.user_id, entityType: 'user', entityId: cred.user_id, ip: ctx.ip });
    throw fail;
  }
  if (!result.verified) throw fail;
  const { newCounter } = result.authenticationInfo;
  // Counter must increase when the authenticator keeps one (0 = no counter, typical for synced passkeys).
  if ((newCounter > 0 || Number(cred.counter) > 0) && newCounter <= Number(cred.counter)) {
    await cloneSuspected(cred, ctx);
    throw fail;
  }
  await query('UPDATE webauthn_credentials SET counter=$2, last_used_at=now() WHERE id=$1', [cred.id, newCounter]);
  return cred;
}

export async function loginOptions() {
  // username-less: the browser offers the user's passkeys for this site
  const options = await generateAuthenticationOptions({ rpID: rp().rpId, userVerification: 'required', allowCredentials: [] });
  return { challenge_id: await storeChallenge('login', options.challenge), options };
}

export async function login({ challenge_id, response }, ctx = {}) {
  const expectedChallenge = await takeChallenge(challenge_id, 'login');
  const cred = await verifyAssertion({ response, expectedChallenge }, ctx);
  const user = await userModel.findByIdWithSecrets(cred.user_id);
  if (!user || !user.is_active) throw ApiError.forbidden('This account is disabled');
  if (isLocked(user)) throw lockedError(user.locked_until);
  await userModel.recordSuccessfulLogin(user.id);
  await audit.record('auth.login', { actorId: user.id, entityType: 'user', entityId: user.id, metadata: { mfa: true, method: 'passkey' }, ip: ctx.ip });
  return issueSession(user, ctx);
}

export async function reauthOptions(user) {
  const { rows } = await query('SELECT credential_id, transports FROM webauthn_credentials WHERE user_id=$1', [user.id]);
  if (!rows.length) throw ApiError.badRequest('You have no passkeys yet');
  const options = await generateAuthenticationOptions({
    rpID: rp().rpId, userVerification: 'required', allowCredentials: rows.map((c) => ({ id: c.credential_id, transports: c.transports })),
  });
  return { challenge_id: await storeChallenge('reauth', options.challenge, user.id), options };
}

export async function reauth(user, sessionId, { challenge_id, response }, ctx = {}) {
  const expectedChallenge = await takeChallenge(challenge_id, 'reauth', user.id);
  await verifyAssertion({ response, expectedChallenge, expectUserId: user.id }, ctx);
  await sessionModel.markReauthenticated(sessionId);
  await audit.record('auth.reauth', { actorId: user.id, entityType: 'session', entityId: sessionId, metadata: { method: 'passkey' }, ip: ctx.ip });
  return { reauthenticated: true, valid_for_seconds: config.security.reauthWindowSeconds };
}

