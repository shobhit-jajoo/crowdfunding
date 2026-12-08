// TOTP (RFC 6238) on HOTP (RFC 4226), HMAC-SHA1, 6 digits, 30 s step — what authenticator apps
// (Google Authenticator, Microsoft Authenticator, 1Password, Authy…) expect. No dependencies.
import crypto from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/=+$|\s/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx === -1) throw new Error('Invalid base32');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** New 160-bit secret, base32 encoded. */
export const generateSecret = () => base32Encode(crypto.randomBytes(20));

export function hotp(secretBuf, counter, digits = 6, algo = 'sha1') {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac(algo, secretBuf).update(msg).digest();
  const off = h[h.length - 1] & 0x0f;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export const timeStep = (nowMs = Date.now(), period = 30) => Math.floor(nowMs / 1000 / period);

export function totp(secretB32, nowMs = Date.now()) {
  return hotp(base32Decode(secretB32), timeStep(nowMs));
}

/**
 * Verify a code within ±window steps (clock drift). Returns the matched time-step, or null.
 * Callers MUST reject steps <= the last accepted step to stop code replay.
 */
export function verifyTotp(secretB32, code, { nowMs = Date.now(), window = 1 } = {}) {
  if (!/^\d{6}$/.test(String(code))) return null;
  const key = base32Decode(secretB32);
  const step = timeStep(nowMs);
  for (let d = -window; d <= window; d++) {
    const candidate = hotp(key, step + d);
    if (crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(String(code)))) return step + d;
  }
  return null;
}

export function otpauthUri({ secret, account, issuer = 'FundTrace' }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
