// Object storage for media. Two drivers with the same interface:
//   local — files under MEDIA_LOCAL_DIR, served by the backend at /media (development only)
//   s3    — any S3-compatible store (Cloudflare R2, AWS S3, MinIO), served to users via a CDN at
//           MEDIA_PUBLIC_BASE_URL. The bucket itself stays private to the internet except through the CDN.
// Keys are content-addressed (hash in the name), so objects are immutable and cacheable forever.
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config/env.js';

const KEY_RE = /^campaigns\/[0-9a-f-]{36}\/[0-9a-f]{24}-(400|800|1600)\.webp$/;
export const isValidKey = (key) => KEY_RE.test(key);

const CACHE = 'public, max-age=31536000, immutable';

// ---------------------------------------------------------------- local driver
function localPath(key) {
  if (!isValidKey(key)) throw new Error('Invalid media key');
  const root = path.resolve(config.media.localDir);
  const full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error('Path traversal blocked');
  return full;
}

const local = {
  async put(key, buffer) {
    const p = localPath(key);
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, buffer, { flag: 'w' });
  },
  async remove(key) {
    await fs.rm(localPath(key), { force: true });
  },
  root: () => path.resolve(config.media.localDir),
};

// ---------------------------------------------------------------- s3 driver (lazy-loaded SDK)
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

const remote = {
  async put(key, buffer) {
    if (!isValidKey(key)) throw new Error('Invalid media key');
    const { PutObjectCommand } = await import('@aws-sdk/client-s3');
    await (await s3()).send(new PutObjectCommand({
      Bucket: config.media.s3.bucket,
      Key: key,
      Body: buffer,
      ContentType: 'image/webp',
      CacheControl: CACHE,
    }));
  },
  async remove(key) {
    if (!isValidKey(key)) throw new Error('Invalid media key');
    const { DeleteObjectCommand } = await import('@aws-sdk/client-s3');
    await (await s3()).send(new DeleteObjectCommand({ Bucket: config.media.s3.bucket, Key: key }));
  },
};

const driver = () => (config.media.driver === 's3' ? remote : local);

export const putObject = (key, buffer) => driver().put(key, buffer);
export const removeObject = (key) => driver().remove(key);
export const publicUrl = (key) => `${config.media.publicBaseUrl}/${key}`;
export const localRoot = () => local.root();
export const CACHE_CONTROL = CACHE;
