import crypto from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { signToken, signMfaToken, verifyToken } from '../utils/jwt.js';
import { randomToken, sha256Hex } from '../utils/crypto.js';
import { seal, open } from '../utils/secretBox.js';
import { generateSecret, verifyTotp, otpauthUri } from '../utils/totp.js';
import { config } from '../config/env.js';
import { PRIVILEGED_ROLES } from '../middleware/auth.js';
import * as userModel from '../models/user.model.js';
import * as sessionModel from '../models/session.model.js';
import * as audit from './audit.service.js';
import { verifyGoogleIdToken } from '../utils/googleIdToken.js';
import { SELF_REGISTER_ROLES } from '../validators/auth.validators.js';
import { sendVerificationQuietly } from './emailVerification.service.js';

// Real bcrypt hash (same cost) so unknown-email / locked paths take as long as a real check.
let dummyHash;
const equaliseTiming = async (pw) => verifyPassword(pw, (dummyHash ??= await hashPassword(randomToken())));
const mfaAad = (userId) => `mfa:${userId}`; // binds a sealed secret to its user (no copy-paste between rows)

function accessTokenFor(user, sessionId) {
  return signToken({ sub: user.id, role: user.role, sid: sessionId });
}

export function publicUser(u) {
  return {
    id: u.id, email: u.email, full_name: u.full_name, role: u.role, is_active: u.is_active,
    mfa_enabled: Boolean(u.mfa_enabled), has_password: u.has_password !== false, google_linked: Boolean(u.google_linked),
    email_verified: Boolean(u.email_verified_at), passkey_count: Number(u.passkey_count || 0),
  };
}

export async function issueSession(user, ctx = {}) {
  if (config.session.single) await sessionModel.deleteByUser(user.id);
  const refreshToken = randomToken();
  const absoluteExpiresAt = new Date(Date.now() + config.session.absoluteSeconds * 1000);
  const session = await sessionModel.createSession({
    userId: user.id,
    refreshHash: sha256Hex(refreshToken),
    userAgent: ctx.userAgent?.slice(0, 300),
    ip: ctx.ip,
    absoluteExpiresAt,
  });
  return {
    user: publicUser(user),
    accessToken: accessTokenFor(user, session.id),
    refreshToken,
    refreshExpiresAt: absoluteExpiresAt,
    sessionId: session.id,
  };
}

export function lockedError(until) {
  const mins = Math.max(1, Math.ceil((new Date(until).getTime() - Date.now()) / 60000));
  return new ApiError(429, `Too many failed attempts. Try again in ${mins} minute(s).`, { code: 'ACCOUNT_LOCKED' });
}
export const isLocked = (u) => u.locked_until && new Date(u.locked_until).getTime() > Date.now();

async function countFailure(user, ctx, reason) {
  const { count, lockedUntil } = await userModel.recordFailedLogin(user.id, config.security.lockoutThreshold, config.security.lockoutMinutes);
  await audit.record('auth.login_failed', { actorId: user.id, entityType: 'user', entityId: user.id, metadata: { reason, count }, ip: ctx.ip });
  if (lockedUntil && new Date(lockedUntil).getTime() > Date.now() && count % config.security.lockoutThreshold === 0) {
    await audit.record('auth.lockout', { actorId: user.id, entityType: 'user', entityId: user.id, metadata: { count, lockedUntil }, ip: ctx.ip });
    throw lockedError(lockedUntil);
  }
}

// ------------------------------------------------------------------ register / login

export async function register({ full_name, email, password, role }, ctx) {
  if (await userModel.emailExists(email)) throw ApiError.conflict('An account with this email already exists');
  const passwordHash = await hashPassword(password);
  const user = await userModel.createUser({ email, fullName: full_name, passwordHash, role });
  await audit.record('auth.register', { actorId: user.id, entityType: 'user', entityId: user.id, metadata: { role }, ip: ctx.ip });
  await sendVerificationQuietly(user);
  return issueSession(user, ctx);
}

/**
 * Password step. Returns a session, or — when MFA is on — { mfaRequired, mfaToken } and NO session.
 * Failed attempts (password or MFA) count toward an exponential lockout.
 */
export async function login({ email, password }, ctx) {
  const record = await userModel.findByEmailWithHash(email);
  const genericFail = ApiError.unauthorized('Invalid email or password');
  if (!record) {
    await equaliseTiming(password);
    await audit.record('auth.login_failed', { metadata: { reason: 'unknown_email', emailHash: sha256Hex(email).slice(0, 16) }, ip: ctx.ip });
    throw genericFail;
  }
  if (isLocked(record)) {
    await equaliseTiming(password);
    throw lockedError(record.locked_until);
  }
  const passOk = record.password_hash ? await verifyPassword(password, record.password_hash) : (await equaliseTiming(password), false);
  if (!passOk) {
    await countFailure(record, ctx, record.password_hash ? 'bad_password' : 'no_password_google_account');
    throw genericFail;
  }
  if (!record.is_active) throw ApiError.forbidden('This account is disabled');

  if (record.mfa_enabled) {
    await audit.record('auth.password_ok_mfa_pending', { actorId: record.id, entityType: 'user', entityId: record.id, ip: ctx.ip });
    return { mfaRequired: true, mfaToken: signMfaToken(record.id) };
  }
  await userModel.recordSuccessfulLogin(record.id);
  await audit.record('auth.login', { actorId: record.id, entityType: 'user', entityId: record.id, metadata: { mfa: false }, ip: ctx.ip });
  return issueSession(record, ctx);
}

/** Check a TOTP code (with replay guard) or consume a recovery code. Returns true/false. */
async function checkSecondFactor(user, { code, recovery_code }) {
  if (!user.mfa_enabled || !user.mfa_secret_enc) return false;
  if (code) {
    const secret = open(user.mfa_secret_enc, mfaAad(user.id));
    const step = verifyTotp(secret, code);
    return step !== null && (await userModel.advanceMfaStep(user.id, step));
  }
  if (recovery_code) {
    return userModel.consumeRecoveryCode(user.id, sha256Hex(recovery_code.toLowerCase()));
  }
  return false;
}

export async function completeMfaLogin({ mfa_token, code, recovery_code }, ctx) {
  let claims;
  try {
    claims = verifyToken(mfa_token, 'mfa');
  } catch {
    throw ApiError.unauthorized('Your sign-in attempt expired, please start again');
  }
  const user = await userModel.findByIdWithSecrets(claims.sub);
  if (!user || !user.is_active) throw ApiError.unauthorized('Your sign-in attempt expired, please start again');
  if (isLocked(user)) throw lockedError(user.locked_until);
  if (!(await checkSecondFactor(user, { code, recovery_code }))) {
    await countFailure(user, ctx, 'bad_mfa');
    throw ApiError.unauthorized('Invalid verification code');
  }
  await userModel.recordSuccessfulLogin(user.id);
  await audit.record('auth.login', {
    actorId: user.id, entityType: 'user', entityId: user.id, metadata: { mfa: true, recovery: Boolean(recovery_code) }, ip: ctx.ip,
  });
  return issueSession(user, ctx);
}

// ------------------------------------------------------------------ refresh / logout

export async function refresh(rawToken) {
  const invalid = ApiError.unauthorized('Session expired, please sign in again');
  if (!rawToken || rawToken.length > 200) throw invalid;

  const session = await sessionModel.findByRefreshHash(sha256Hex(rawToken));
  if (!session || session.revoked_at) throw invalid;

  const now = Date.now();
  const idleMs = config.session.idleSeconds * 1000;
  if (now - new Date(session.last_used_at).getTime() > idleMs || now > new Date(session.absolute_expires_at).getTime()) {
    await sessionModel.deleteById(session.id);
    throw invalid;
  }
  const user = await userModel.findById(session.user_id);
  if (!user || !user.is_active) {
    await sessionModel.deleteById(session.id);
    throw invalid;
  }
  const newRefresh = randomToken();
  await sessionModel.rotate(session.id, sha256Hex(newRefresh));
  return {
    user: publicUser(user),
    accessToken: accessTokenFor(user, session.id),
    refreshToken: newRefresh,
    refreshExpiresAt: session.absolute_expires_at,
  };
}

export async function logout(rawToken, ctx = {}) {
  if (!rawToken) return;
  const session = await sessionModel.findByRefreshHash(sha256Hex(rawToken));
  if (session) {
    await sessionModel.deleteById(session.id);
    await audit.record('auth.logout', { actorId: session.user_id, entityType: 'session', entityId: session.id, ip: ctx.ip });
  }
}

// ------------------------------------------------------------------ step-up re-authentication

export async function reauthenticate(user, sessionId, { password, google_id_token, code, recovery_code }, ctx) {
  const record = await userModel.findByIdWithSecrets(user.id);
  if (isLocked(record)) throw lockedError(record.locked_until);
  let passOk = false;
  if (google_id_token) {
    // Step-up with Google: same linked identity, and a FRESH Google sign-in (not a cached token).
    const g = await verifyGoogleIdToken(google_id_token).catch(() => null);
    passOk = Boolean(g && record.google_sub && g.sub === record.google_sub
      && Math.floor(Date.now() / 1000) - g.authTime <= config.security.reauthWindowSeconds);
  } else if (password && record.password_hash) {
    passOk = await verifyPassword(password, record.password_hash);
  }
  const mfaOk = !record.mfa_enabled || (passOk && (await checkSecondFactor(record, { code, recovery_code })));
  if (!passOk || !mfaOk) {
    await audit.record('auth.reauth_failed', { actorId: user.id, entityType: 'user', entityId: user.id, ip: ctx.ip });
    await countFailure(record, ctx, 'bad_reauth');
    throw ApiError.unauthorized(record.mfa_enabled ? 'Password or code is incorrect' : 'Password is incorrect');
  }
  await userModel.recordSuccessfulLogin(user.id);
  await sessionModel.markReauthenticated(sessionId);
  await audit.record('auth.reauth', { actorId: user.id, entityType: 'session', entityId: sessionId, ip: ctx.ip });
  return { reauthenticated: true, valid_for_seconds: config.security.reauthWindowSeconds };
}

// ------------------------------------------------------------------ password / email (step-up required)

/** Change password and revoke EVERY session (all devices), then start a fresh one for this device. */
export async function changePassword(user, { new_password }, ctx) {
  await userModel.setPassword(user.id, await hashPassword(new_password));
  await sessionModel.deleteByUser(user.id);
  await audit.record('auth.password_changed', { actorId: user.id, entityType: 'user', entityId: user.id, ip: ctx.ip });
  const fresh = await userModel.findById(user.id);
  return issueSession(fresh, ctx);
}

export async function changeEmail(user, sessionId, { new_email }, ctx) {
  if (await userModel.emailExists(new_email)) throw ApiError.conflict('That email is already in use');
  const updated = await userModel.setEmail(user.id, new_email);
  await sessionModel.deleteOthers(user.id, sessionId);
  await audit.record('auth.email_changed', {
    actorId: user.id, entityType: 'user', entityId: user.id,
    metadata: { oldHash: sha256Hex(user.email).slice(0, 16), newHash: sha256Hex(new_email).slice(0, 16) }, ip: ctx.ip,
  });
  await sendVerificationQuietly(updated); // the new address must be confirmed again
  return publicUser(updated);
}

// ------------------------------------------------------------------ MFA enrolment

function newRecoveryCodes(n = 10) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const pick = () => Array.from(crypto.randomBytes(5), (b) => alphabet[b % alphabet.length]).join('');
  const codes = Array.from({ length: n }, () => `${pick()}-${pick()}`);
  return { codes, hashes: codes.map((c) => sha256Hex(c)) };
}

export async function beginMfaSetup(user) {
  if (user.mfa_enabled) throw ApiError.conflict('Two-factor authentication is already enabled');
  const secret = generateSecret();
  await userModel.setPendingMfa(user.id, seal(secret, mfaAad(user.id)));
  return { secret, otpauth_uri: otpauthUri({ secret, account: user.email }) };
}

export async function confirmMfaSetup(user, { code }, ctx) {
  const record = await userModel.findByIdWithSecrets(user.id);
  if (record.mfa_enabled) throw ApiError.conflict('Two-factor authentication is already enabled');
  if (!record.mfa_pending_enc) throw ApiError.badRequest('Start the setup first');
  const secret = open(record.mfa_pending_enc, mfaAad(user.id));
  const step = verifyTotp(secret, code);
  if (step === null) throw ApiError.badRequest('That code is not valid — check your device clock and try again');
  const { codes, hashes } = newRecoveryCodes();
  await userModel.enableMfa(user.id, seal(secret, mfaAad(user.id)), hashes, step);
  await audit.record('auth.mfa_enabled', { actorId: user.id, entityType: 'user', entityId: user.id, ip: ctx.ip });
  return { enabled: true, recovery_codes: codes }; // shown ONCE; only hashes are stored
}

export async function disableMfa(user, ctx) {
  if (PRIVILEGED_ROLES.includes(user.role)) {
    throw ApiError.forbidden('Two-factor authentication is mandatory for this role');
  }
  await userModel.disableMfa(user.id);
  await audit.record('auth.mfa_disabled', { actorId: user.id, entityType: 'user', entityId: user.id, ip: ctx.ip });
  return { enabled: false };
}

export async function regenerateRecoveryCodes(user, ctx) {
  if (!user.mfa_enabled) throw ApiError.badRequest('Two-factor authentication is not enabled');
  const { codes, hashes } = newRecoveryCodes();
  await userModel.setRecoveryCodes(user.id, hashes);
  await audit.record('auth.mfa_recovery_regenerated', { actorId: user.id, entityType: 'user', entityId: user.id, ip: ctx.ip });
  return { recovery_codes: codes };
}


// ------------------------------------------------------------------ Google sign-in (Firebase)

/**
 * Sign in (or sign up) with a Firebase ID token for a Google account.
 *  - Known Google identity → normal login (lockout + MFA still apply).
 *  - Unknown identity, unused email → new contributor/creator account (never a privileged role).
 *  - Unknown identity, email already registered → refuse with ACCOUNT_EXISTS. We never auto-merge:
 *    emails are not verified at password sign-up, so auto-linking would let someone who pre-registered
 *    a victim's address keep a password into the victim's account (account pre-hijacking).
 *    The owner signs in with their password and links Google from account settings instead.
 */
export async function googleSignIn({ id_token, role }, ctx) {
  const g = await verifyGoogleIdToken(id_token);
  let user = await userModel.findByGoogleSub(g.sub);
  let created = false;
  if (!user) {
    if (await userModel.emailExists(g.email)) {
      await audit.record('auth.google_blocked_existing_email', { metadata: { emailHash: sha256Hex(g.email).slice(0, 16) }, ip: ctx.ip });
      throw new ApiError(409, 'An account with this email already exists. Sign in with your password, then link Google in Account security.', { code: 'ACCOUNT_EXISTS' });
    }
    const safeRole = SELF_REGISTER_ROLES.includes(role) ? role : 'contributor';
    const fullName = (g.name && g.name.trim().length >= 2 ? g.name.trim() : g.email.split('@')[0]).slice(0, 120);
    user = await userModel.createGoogleUser({ email: g.email, fullName, role: safeRole, sub: g.sub });
    created = true;
    await audit.record('auth.register', { actorId: user.id, entityType: 'user', entityId: user.id, metadata: { role: safeRole, method: 'google' }, ip: ctx.ip });
  }
  if (!user.is_active) throw ApiError.forbidden('This account is disabled');
  if (isLocked(user)) throw lockedError(user.locked_until);

  if (user.mfa_enabled) {
    await audit.record('auth.password_ok_mfa_pending', { actorId: user.id, entityType: 'user', entityId: user.id, metadata: { method: 'google' }, ip: ctx.ip });
    return { mfaRequired: true, mfaToken: signMfaToken(user.id) };
  }
  await userModel.recordSuccessfulLogin(user.id);
  await audit.record('auth.login', { actorId: user.id, entityType: 'user', entityId: user.id, metadata: { mfa: false, method: 'google', created }, ip: ctx.ip });
  return { ...(await issueSession(user, ctx)), created };
}

/** Link a Google identity to the signed-in account (step-up required by the route). */
export async function linkGoogle(user, { id_token }, ctx) {
  const g = await verifyGoogleIdToken(id_token);
  const owner = await userModel.findByGoogleSub(g.sub);
  if (owner && owner.id !== user.id) throw ApiError.conflict('That Google account is already linked to another FundTrace account');
  await userModel.linkGoogle(user.id, g.sub);
  await audit.record('auth.google_linked', { actorId: user.id, entityType: 'user', entityId: user.id, ip: ctx.ip });
  return publicUser(await userModel.findById(user.id));
}

export async function unlinkGoogle(user, ctx) {
  const record = await userModel.findByIdWithSecrets(user.id);
  if (!record.password_hash) throw ApiError.conflict('Set a password before unlinking Google, or you would be locked out');
  await userModel.unlinkGoogle(user.id);
  await audit.record('auth.google_unlinked', { actorId: user.id, entityType: 'user', entityId: user.id, ip: ctx.ip });
  return publicUser(await userModel.findById(user.id));
}
