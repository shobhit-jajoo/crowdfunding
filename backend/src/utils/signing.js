// Platform digital signatures (Ed25519) for donation receipts.
// The private key comes from RECEIPT_SIGNING_KEY (PKCS#8 PEM, base64-encoded in env; a KMS/HSM in
// production). The public key is published at GET /api/keys so anyone can verify a receipt OFFLINE.
// Key id (kid) = first 16 hex chars of SHA-256(raw public key) → supports rotation (old kids stay listed).
import crypto from 'node:crypto';
import { config } from '../config/env.js';
import { ApiError } from './ApiError.js';
import { canonicalize } from './crypto.js';

let cached = null;
function keys() {
  if (cached) return cached;
  if (!config.signing.privateKeyB64) throw new ApiError(503, 'Receipt signing is not configured');
  const privateKey = crypto.createPrivateKey(Buffer.from(config.signing.privateKeyB64, 'base64').toString('utf8'));
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('RECEIPT_SIGNING_KEY must be an Ed25519 key');
  const publicKey = crypto.createPublicKey(privateKey);
  const raw = publicKey.export({ format: 'jwk' }).x; // base64url raw 32-byte key
  const kid = crypto.createHash('sha256').update(Buffer.from(raw, 'base64url')).digest('hex').slice(0, 16);
  cached = { privateKey, publicKey, kid, jwk: { kty: 'OKP', crv: 'Ed25519', x: raw, kid, alg: 'EdDSA', use: 'sig' } };
  return cached;
}

export const signingEnabled = () => Boolean(config.signing.privateKeyB64);

/** Sign a JSON payload (canonicalised: sorted keys, no whitespace). */
export function signPayload(payload) {
  const k = keys();
  const message = Buffer.from(canonicalize(payload), 'utf8');
  return { alg: 'Ed25519', kid: k.kid, signature: crypto.sign(null, message, k.privateKey).toString('base64url') };
}

/** Verify against the published key set. Returns true/false (unknown kid → false). */
export function verifyPayload(payload, { kid, signature }) {
  const k = keys();
  if (kid !== k.kid || typeof signature !== 'string') return false;
  try {
    return crypto.verify(null, Buffer.from(canonicalize(payload), 'utf8'), k.publicKey, Buffer.from(signature, 'base64url'));
  } catch {
    return false;
  }
}

export function publicKeySet() {
  const k = keys();
  return {
    keys: [{ ...k.jwk, public_key_pem: k.publicKey.export({ type: 'spki', format: 'pem' }) }],
    how_to_verify: 'Ed25519 signature over the receipt object serialised as canonical JSON (keys sorted recursively, no whitespace), UTF-8 encoded; signature is base64url.',
  };
}

/** Helper for setup: generate a new key, returned base64(PEM) ready for RECEIPT_SIGNING_KEY. */
export function generateSigningKeyB64() {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  return Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })).toString('base64');
}
