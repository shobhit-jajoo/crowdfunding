// Untrusted image → safe, normalised WebP variants.
// Defences: byte-size limit (upload layer), real decode (not trusting name/MIME), format allow-list,
// pixel limit against decompression bombs, EXIF/GPS/ICC/XMP metadata stripped by re-encoding,
// EXIF orientation applied, animation dropped (first frame only), SVG never accepted.
import crypto from 'node:crypto';
import sharp from 'sharp';
import { ApiError } from '../utils/ApiError.js';

const ALLOWED = new Set(['jpeg', 'png', 'webp', 'avif']);
const MAX_INPUT_PIXELS = 40_000_000; // ~ 8000 x 5000
const MIN_SIDE = 300;
export const WIDTHS = [400, 800, 1600];

sharp.concurrency(2);
sharp.cache(false);

export async function processImage(buffer) {
  let meta;
  try {
    meta = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' }).metadata();
  } catch {
    throw ApiError.badRequest('That file is not a valid image');
  }
  if (!ALLOWED.has(meta.format)) throw ApiError.badRequest('Use a JPEG, PNG, WebP or AVIF image');
  if ((meta.width || 0) < MIN_SIDE || (meta.height || 0) < MIN_SIDE) {
    throw ApiError.badRequest(`Image must be at least ${MIN_SIDE}×${MIN_SIDE} pixels`);
  }

  const base = () =>
    sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', animated: false })
      .rotate() // apply EXIF orientation, then metadata is dropped (sharp drops metadata by default)
      .toColorspace('srgb');

  const variants = [];
  for (const w of WIDTHS) {
    const { data, info } = await base()
      .resize({ width: w, withoutEnlargement: true })
      .webp({ quality: w >= 1600 ? 82 : 78, effort: 4 })
      .toBuffer({ resolveWithObject: true });
    variants.push({ width: w, buffer: data, outWidth: info.width, outHeight: info.height, bytes: info.size });
  }
  const largest = variants.at(-1);
  const sha256 = crypto.createHash('sha256').update(largest.buffer).digest('hex');
  return { sha256, width: largest.outWidth, height: largest.outHeight, bytes: largest.bytes, variants };
}
