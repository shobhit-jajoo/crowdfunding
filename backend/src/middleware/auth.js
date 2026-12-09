// Authentication + authorization middleware. Roles are enforced HERE on the backend,
// independently of anything the frontend does.
import { ApiError } from '../utils/ApiError.js';
import { verifyToken } from '../utils/jwt.js';
import { config, isAllowedOrigin } from '../config/env.js';
import { query } from '../db/pool.js';

// Roles whose accounts can change platform state for others — MFA is mandatory for them.
export const PRIVILEGED_ROLES = ['administrator', 'auditor'];

/**
 * Resolve a bearer token to { user, session }. The access token is only valid while its session
 * still exists (not revoked, not past its hard cap) — so logout, single-session enforcement and
 * "revoke all sessions on password change" take effect immediately, not after the 15-min TTL.
 */
async function resolve(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return null;
  let claims;
  try {
    claims = verifyToken(token, 'access');
  } catch {
    throw ApiError.unauthorized('Invalid or expired token');
  }
  const { rows } = await query(
    `SELECT u.id, u.email, u.full_name, u.role, u.is_active, u.mfa_enabled, u.created_at, u.updated_at,
            (u.password_hash IS NOT NULL) AS has_password, (u.google_sub IS NOT NULL) AS google_linked,
            u.email_verified_at, (SELECT count(*)::int FROM webauthn_credentials w WHERE w.user_id = u.id) AS passkey_count,
            s.id AS session_id, s.reauth_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = $1 AND s.user_id = $2 AND s.revoked_at IS NULL AND s.absolute_expires_at > now()`,
    [claims.sid, claims.sub],
  );
  const row = rows[0];
  if (!row || !row.is_active) throw ApiError.unauthorized('Session ended, please sign in again');
  const { session_id, reauth_at, ...user } = row;
  return { user, session: { id: session_id, reauthAt: reauth_at } };
}

export async function requireAuth(req, _res, next) {
  try {
    const r = await resolve(req);
    if (!r) throw ApiError.unauthorized('Authentication required');
    req.user = r.user;
    req.session = r.session;
    next();
  } catch (e) {
    next(e);
  }
}

// Populates req.user if a valid token is present, but never rejects when it is absent/invalid.
export async function optionalAuth(req, _res, next) {
  try {
    const r = await resolve(req);
    if (r) { req.user = r.user; req.session = r.session; }
  } catch {
    /* treated as anonymous */
  }
  next();
}

/**
 * Role gate. Privileged roles additionally need MFA enabled before they can use privileged routes
 * (they can still sign in and reach /auth/mfa/* to enrol).
 */
export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(ApiError.unauthorized('Authentication required'));
    if (!roles.includes(req.user.role)) return next(ApiError.forbidden('You do not have access to this resource'));
    if (PRIVILEGED_ROLES.includes(req.user.role) && !req.user.mfa_enabled) {
      return next(new ApiError(403, 'Two-factor authentication must be enabled for this account', { code: 'MFA_SETUP_REQUIRED' }));
    }
    next();
  };
}

/** Step-up: high-risk actions need a password (+MFA) re-check within the last few minutes. */
export function requireRecentAuth(req, _res, next) {
  const at = req.session?.reauthAt ? new Date(req.session.reauthAt).getTime() : 0;
  if (Date.now() - at > config.security.reauthWindowSeconds * 1000) {
    return next(new ApiError(403, 'Please confirm your password to continue', { code: 'REAUTH_REQUIRED' }));
  }
  next();
}

/**
 * CSRF defence for the cookie-authenticated endpoints (/auth/refresh, /auth/logout). The cookie is
 * SameSite=Strict already; additionally reject browser requests from a foreign Origin. Non-browser
 * clients send no Origin/Sec-Fetch-Site and cannot be CSRF vectors.
 */
export function sameOriginOnly(req, _res, next) {
  const origin = req.get('origin');
  const site = req.get('sec-fetch-site');
  if (origin && !isAllowedOrigin(origin)) return next(ApiError.forbidden('Cross-site request blocked'));
  if (!origin && site && !['same-origin', 'same-site', 'none'].includes(site)) {
    return next(ApiError.forbidden('Cross-site request blocked'));
  }
  next();
}
