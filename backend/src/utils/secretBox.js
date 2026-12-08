// AES-256-GCM authenticated encryption for small secrets at rest (e.g. TOTP seeds).
// Format: "v1:<iv b64url>:<tag b64url>:<ciphertext b64url>". The version prefix allows key rotation;
// in production the key should come from a KMS/secret manager (see docs/SECURITY.md).
import crypto from 'node:crypto';
import { config } from '../config/env.js';
import { ApiError } from './ApiError.js';

function key() {
  if (!config.security.mfaKey) throw new ApiError(503, 'Encryption key is not configured on the server');
  return Buffer.from(config.security.mfaKey, 'hex');
}

export function seal(plaintext, aad = '') {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  if (aad) cipher.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join(':');
}

/** Decrypt; throws if the ciphertext, tag, AAD or key is wrong (tamper detection). */
export function open(sealed, aad = '') {
  const [v, iv, tag, ct] = String(sealed).split(':');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Unsupported sealed format');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
  if (aad) decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}
