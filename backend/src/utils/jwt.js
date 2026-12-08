// JWT signing/verification. Secret comes from config (env) — never hard-coded or exposed to clients.
// Algorithm, issuer and audience are pinned so tokens can't be confused across purposes or systems,
// and every token carries a `typ` (access | mfa) that verification enforces.
import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';

const base = () => ({ algorithm: 'HS256', issuer: config.jwt.issuer, audience: config.jwt.audience });

export function signToken(payload) {
  return jwt.sign({ ...payload, typ: 'access' }, config.jwt.secret, { ...base(), expiresIn: config.jwt.accessTtl });
}

/** Short-lived token proving the password step passed; only exchangeable for a session with MFA. */
export function signMfaToken(userId) {
  return jwt.sign({ sub: userId, typ: 'mfa' }, config.jwt.secret, { ...base(), expiresIn: '5m' });
}

export function verifyToken(token, typ = 'access') {
  const claims = jwt.verify(token, config.jwt.secret, {
    algorithms: ['HS256'],
    issuer: config.jwt.issuer,
    audience: config.jwt.audience,
  });
  if (claims.typ !== typ) throw new Error('Wrong token type');
  return claims;
}
