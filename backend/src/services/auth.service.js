import { ApiError } from '../utils/ApiError.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { signToken } from '../utils/jwt.js';
import { randomToken, sha256Hex } from '../utils/crypto.js';
import { config } from '../config/env.js';
import * as userModel from '../models/user.model.js';
import * as sessionModel from '../models/session.model.js';

function accessTokenFor(user, sessionId) {
  return signToken({ sub: user.id, role: user.role, email: user.email, sid: sessionId });
}

function publicUser(u) {
  return { id: u.id, email: u.email, full_name: u.full_name, role: u.role, is_active: u.is_active };
}

/**
 * Start a session: (optionally) drop the user's other sessions for single-session enforcement,
 * create a session row with a hashed refresh token, and mint an access token.
 * Returns the raw refresh token (set as an httpOnly cookie by the caller) — never stored in plaintext.
 */
async function issueSession(user, ctx = {}) {
  if (config.session.single) await sessionModel.deleteByUser(user.id);
  const refreshToken = randomToken();
  const absoluteExpiresAt = new Date(Date.now() + config.session.absoluteSeconds * 1000);
  const session = await sessionModel.createSession({
    userId: user.id,
    refreshHash: sha256Hex(refreshToken),
    userAgent: ctx.userAgent,
    ip: ctx.ip,
    absoluteExpiresAt,
  });
  return {
    user: publicUser(user),
    accessToken: accessTokenFor(user, session.id),
    refreshToken,
    refreshExpiresAt: absoluteExpiresAt,
  };
}

export async function register({ full_name, email, password, role }, ctx) {
  if (await userModel.emailExists(email)) throw ApiError.conflict('An account with this email already exists');
  const passwordHash = await hashPassword(password);
  const user = await userModel.createUser({ email, fullName: full_name, passwordHash, role });
  return issueSession(user, ctx);
}

export async function login({ email, password }, ctx) {
  const record = await userModel.findByEmailWithHash(email);
  const genericFail = ApiError.unauthorized('Invalid email or password');
  if (!record) {
    await verifyPassword(password, '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinv'); // constant-time-ish
    throw genericFail;
  }
  if (!(await verifyPassword(password, record.password_hash))) throw genericFail;
  if (!record.is_active) throw ApiError.forbidden('This account is disabled');
  return issueSession(record, ctx);
}

/**
 * Validate + rotate a refresh token. Enforces idle timeout and absolute cap. Single-use: on success
 * the stored hash is replaced, so a replayed old token is rejected (and the session is killed).
 */
export async function refresh(rawToken, ctx = {}) {
  const invalid = ApiError.unauthorized('Session expired, please sign in again');
  if (!rawToken) throw invalid;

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

export async function logout(rawToken) {
  if (!rawToken) return;
  const session = await sessionModel.findByRefreshHash(sha256Hex(rawToken));
  if (session) await sessionModel.deleteById(session.id);
}
