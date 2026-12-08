// PRIVATE object storage for encrypted documents. Deliberately separate from public media:
//   local — DOCS_LOCAL_DIR on disk; there is NO static route to it, ever.
//   s3    — DOCS_S3_BUCKET, a private bucket with no CDN/public access (same S3 credentials as media).
// Blobs here are AES-256-GCM ciphertext; even a storage leak exposes nothing readable.
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config/env.js';

const KEY_RE = /^documents\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.bin$/;
export const docKey = (campaignId, docId) => `documents/${campaignId}/${docId}.bin`;

function check(key) {
  if (!KEY_RE.test(key)) throw new Error('Invalid document key');
}

function localPath(key) {
  check(key);
  const root = path.resolve(config.docs.localDir);
  const full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error('Path traversal blocked');
  return full;
}

let s3Client = null;
async function s3() {
  if (!s3Client) {
    const { S3Client } = await import('@aws-sdk/client-s3');
    const c = config.media.s3;
    s3Client = new S3Client({
      region: c.region,
      endpoint: c.endpoint,
      forcePathStyle: Boolean(c.endpoint),
      credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
    });
  }
  return s3Client;
}

const useS3 = () => config.docs.driver === 's3';

export async function putPrivate(key, buffer) {
  check(key);
  if (useS3()) {
    const { PutObjectCommand } = await import('@aws-sdk/client-s3');
    await (await s3()).send(new PutObjectCommand({
      Bucket: config.docs.bucket, Key: key, Body: buffer,
      ContentType: 'application/octet-stream', ServerSideEncryption: config.media.s3.endpoint ? undefined : 'AES256',
    }));
    return;
  }
  const p = localPath(key);
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, buffer, { flag: 'wx' }); // never overwrite an existing blob
}

export async function getPrivate(key) {
  check(key);
  if (useS3()) {
    const { GetObjectCommand } = await import('@aws-sdk/client-s3');
    const out = await (await s3()).send(new GetObjectCommand({ Bucket: config.docs.bucket, Key: key }));
    return Buffer.from(await out.Body.transformToByteArray());
  }
  return fs.readFile(localPath(key));
}

export async function removePrivate(key) {
  check(key);
  if (useS3()) {
    const { DeleteObjectCommand } = await import('@aws-sdk/client-s3');
    await (await s3()).send(new DeleteObjectCommand({ Bucket: config.docs.bucket, Key: key }));
    return;
  }
  await fs.rm(localPath(key), { force: true });
}
