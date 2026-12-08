// Envelope encryption for documents.
//   plaintext --AES-256-GCM(DEK, iv, AAD)--> ciphertext (+16-byte tag)
//   DEK (32 random bytes) --AES-256-GCM(master key)--> wrapped_key
// AAD binds each ciphertext to its document id and plaintext hash, so blobs can't be swapped between
// rows. GCM authenticates everything: any change to ciphertext, tag, IV, AAD or key fails decryption.
// The master key comes from DOC_ENCRYPTION_KEY (env; a KMS in production — see docs/SECURITY.md).
import crypto from 'node:crypto';
import { config } from '../config/env.js';
import { ApiError } from './ApiError.js';

function masterKey() {
  const hex = config.docEncryptionKey;
  if (!hex || !/^[0-9a-f]{64}$/i.test(hex)) throw new ApiError(503, 'Document encryption is not configured');
  return Buffer.from(hex, 'hex');
}

const aadFor = (docId, sha256) => Buffer.from(`fundtrace:doc:v1:${docId}:${sha256}`);

function gcmEncrypt(key, plaintext, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(aad);
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return { iv, ct, tag: c.getAuthTag() };
}

function gcmDecrypt(key, { iv, ct, tag }, aad) {
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAAD(aad);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]);
}

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Encrypt a document. Returns the blob to store and the metadata to keep in the DB. */
export function encryptDocument(docId, plaintext) {
  const hash = sha256(plaintext);
  const dek = crypto.randomBytes(32);
  try {
    const body = gcmEncrypt(dek, plaintext, aadFor(docId, hash));
    const wrap = gcmEncrypt(masterKey(), dek, Buffer.from(`fundtrace:dek:v1:${docId}`));
    return {
      sha256: hash,
      blob: body.ct,
      ivHex: body.iv.toString('hex'),
      tagHex: body.tag.toString('hex'),
      wrappedKey: ['v1', wrap.iv.toString('base64url'), wrap.tag.toString('base64url'), wrap.ct.toString('base64url')].join(':'),
    };
  } finally {
    dek.fill(0);
  }
}

/** Decrypt and re-verify integrity (plaintext hash must equal the recorded SHA-256). */
export function decryptDocument(row, blob) {
  const [v, iv, tag, ct] = String(row.wrapped_key).split(':');
  if (v !== 'v1') throw new Error('Unsupported key format');
  const dek = gcmDecrypt(
    masterKey(),
    { iv: Buffer.from(iv, 'base64url'), ct: Buffer.from(ct, 'base64url'), tag: Buffer.from(tag, 'base64url') },
    Buffer.from(`fundtrace:dek:v1:${row.id}`),
  );
  try {
    const plain = gcmDecrypt(dek, { iv: Buffer.from(row.enc_iv_hex, 'hex'), ct: blob, tag: Buffer.from(row.enc_tag_hex, 'hex') }, aadFor(row.id, row.sha256_hex));
    if (sha256(plain) !== row.sha256_hex) throw new Error('Integrity check failed');
    return plain;
  } finally {
    dek.fill(0);
  }
}

/** Identify the real file type from its first bytes (never trust the filename or Content-Type). */
export function sniffType(buf) {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  return null;
}
