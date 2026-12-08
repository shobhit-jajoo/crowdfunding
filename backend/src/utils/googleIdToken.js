// Verify Firebase Authentication ID tokens for Google sign-in — server-side, no Firebase Admin SDK.
// Per Firebase's spec: RS256, signed by a key from Google's securetoken JWKS, iss/aud = our project,
// sub non-empty, iat/auth_time in the past, exp in the future. We additionally require that the sign-in
// provider is Google and that Google has verified the email address.
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { config } from '../config/env.js';
import { ApiError } from './ApiError.js';

const JWKS_URL = process.env.GOOGLE_JWKS_URL || 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let jwks = null;
const keys = () => (jwks ??= createRemoteJWKSet(new URL(JWKS_URL), { cooldownDuration: 30_000, cacheMaxAge: 6 * 60 * 60 * 1000 }));

export function googleEnabled() {
  return Boolean(config.google.projectId);
}

/**
 * @returns {{ sub, email, name, authTime }} on success; throws 401 otherwise.
 */
export async function verifyGoogleIdToken(idToken) {
  if (!googleEnabled()) throw new ApiError(503, 'Google sign-in is not configured');
  if (typeof idToken !== 'string' || idToken.length > 4096) throw ApiError.unauthorized('Google sign-in failed');
  const projectId = config.google.projectId;
  let payload;
  try {
    ({ payload } = await jwtVerify(idToken, keys(), {
      algorithms: ['RS256'],
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
      clockTolerance: 30,
    }));
  } catch {
    throw ApiError.unauthorized('Google sign-in failed — please try again');
  }
  const now = Math.floor(Date.now() / 1000);
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) throw ApiError.unauthorized('Google sign-in failed');
  if (typeof payload.auth_time !== 'number' || payload.auth_time > now + 30) throw ApiError.unauthorized('Google sign-in failed');
  if (payload.firebase?.sign_in_provider !== 'google.com') throw ApiError.unauthorized('Only Google accounts are accepted here');
  if (!payload.email || payload.email_verified !== true) throw ApiError.unauthorized('Your Google email address is not verified');
  return {
    sub: payload.sub,
    email: String(payload.email).toLowerCase(),
    name: typeof payload.name === 'string' ? payload.name.slice(0, 120) : null,
    authTime: payload.auth_time,
  };
}
