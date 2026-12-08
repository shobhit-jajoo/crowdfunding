// Campaign image management with object-level authorization.
//  - Owner may add / remove / reorder / caption only while the campaign is draft or rejected
//    (approved content is what the admin reviewed and what donors trust).
//  - Administrators may remove any image (moderation), at any status.
//  - Public reads only for public campaigns (owner/staff can preview drafts).
import { query, withTransaction } from '../db/pool.js';
import { ApiError } from '../utils/ApiError.js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { processImage, WIDTHS } from '../media/imageProcessor.js';
import { putObject, removeObject, publicUrl } from '../media/storage.js';
import * as campaignModel from '../models/campaign.model.js';
import * as audit from './audit.service.js';

const EDITABLE = ['draft', 'rejected'];
const PUBLIC = ['active', 'approved', 'completed'];
const STAFF = ['administrator', 'auditor'];

export function view(img) {
  const srcset = Object.fromEntries(WIDTHS.map((w) => [w, publicUrl(`${img.key_prefix}-${w}.webp`)]));
  return {
    id: img.id,
    alt_text: img.alt_text,
    position: img.position,
    width: img.width,
    height: img.height,
    sha256: img.sha256,
    url: srcset[1600],
    srcset,
  };
}

async function loadCampaign(id) {
  const c = await campaignModel.getById(id);
  if (!c) throw ApiError.notFound('Campaign not found');
  return c;
}

function assertOwnerCanEdit(c, user) {
  if (c.creator_id !== user.id) throw ApiError.forbidden('You can only change images on your own campaigns');
  if (!EDITABLE.includes(c.status)) throw ApiError.conflict('Images can only be changed while the campaign is a draft or rejected');
}

async function listRows(campaignId) {
  const { rows } = await query('SELECT * FROM campaign_images WHERE campaign_id=$1 ORDER BY position, created_at', [campaignId]);
  return rows;
}

// The cover is always the first image; keep campaigns.cover_image_url in sync (used by cards/listing).
async function syncCover(campaignId, client = { query }) {
  const { rows } = await client.query(
    'SELECT key_prefix FROM campaign_images WHERE campaign_id=$1 ORDER BY position, created_at LIMIT 1',
    [campaignId],
  );
  const url = rows[0] ? publicUrl(`${rows[0].key_prefix}-800.webp`) : null;
  await client.query('UPDATE campaigns SET cover_image_url=$2 WHERE id=$1', [campaignId, url]);
}

export async function list(campaignId, requester) {
  const c = await loadCampaign(campaignId);
  const allowed = PUBLIC.includes(c.status) || (requester && (requester.id === c.creator_id || STAFF.includes(requester.role)));
  if (!allowed) throw ApiError.notFound('Campaign not found');
  return (await listRows(campaignId)).map(view);
}

export async function upload(campaignId, user, file, altText, ctx = {}) {
  const c = await loadCampaign(campaignId);
  assertOwnerCanEdit(c, user);
  if (!file) throw ApiError.badRequest('Choose an image to upload');

  const existing = await listRows(campaignId);
  if (existing.length >= config.media.maxPerCampaign) {
    throw ApiError.conflict(`A campaign can have at most ${config.media.maxPerCampaign} images`);
  }

  const img = await processImage(file.buffer);
  if (existing.some((e) => e.sha256 === img.sha256)) throw ApiError.conflict('This image is already on the campaign');
  const keyPrefix = `campaigns/${campaignId}/${img.sha256.slice(0, 24)}`;

  // Upload variants first; if the DB insert then fails, remove them (no orphans, no dangling rows).
  const keys = img.variants.map((v) => `${keyPrefix}-${v.width}.webp`);
  await Promise.all(img.variants.map((v, i) => putObject(keys[i], v.buffer)));
  try {
    const row = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO campaign_images (campaign_id, uploaded_by, key_prefix, sha256, width, height, bytes, alt_text, position)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [campaignId, user.id, keyPrefix, img.sha256, img.width, img.height, img.bytes, altText || '', existing.length],
      );
      await syncCover(campaignId, client);
      return rows[0];
    });
    await audit.record('campaign.image_added', { actorId: user.id, entityType: 'campaign', entityId: campaignId, metadata: { imageId: row.id, sha256: img.sha256 }, ip: ctx.ip });
    return view(row);
  } catch (e) {
    await Promise.all(keys.map((k) => removeObject(k).catch(() => {})));
    if (e.code === '23505') throw ApiError.conflict('This image is already on the campaign');
    throw e;
  }
}

export async function remove(campaignId, imageId, user, ctx = {}) {
  const c = await loadCampaign(campaignId);
  const isAdmin = user.role === 'administrator';
  if (!isAdmin) assertOwnerCanEdit(c, user);

  const { rows } = await query('SELECT * FROM campaign_images WHERE id=$1 AND campaign_id=$2', [imageId, campaignId]);
  const img = rows[0];
  if (!img) throw ApiError.notFound('Image not found'); // also blocks cross-campaign IDOR

  await withTransaction(async (client) => {
    await client.query('DELETE FROM campaign_images WHERE id=$1', [imageId]);
    await client.query(
      `UPDATE campaign_images SET position = sub.rn - 1
       FROM (SELECT id, row_number() OVER (ORDER BY position, created_at) rn FROM campaign_images WHERE campaign_id=$1) sub
       WHERE campaign_images.id = sub.id`,
      [campaignId],
    );
    await syncCover(campaignId, client);
  });
  await Promise.all(WIDTHS.map((w) => removeObject(`${img.key_prefix}-${w}.webp`).catch((e) => logger.warn(`media delete failed: ${e.message}`))));
  await audit.record(isAdmin && c.creator_id !== user.id ? 'campaign.image_moderated' : 'campaign.image_removed', {
    actorId: user.id, entityType: 'campaign', entityId: campaignId, metadata: { imageId, sha256: img.sha256 }, ip: ctx.ip,
  });
}

export async function update(campaignId, user, { order, captions }) {
  const c = await loadCampaign(campaignId);
  assertOwnerCanEdit(c, user);
  const current = await listRows(campaignId);
  const ids = new Set(current.map((r) => r.id));

  await withTransaction(async (client) => {
    if (order) {
      if (order.length !== current.length || !order.every((id) => ids.has(id)) || new Set(order).size !== order.length) {
        throw ApiError.badRequest('Order must list every image of this campaign exactly once');
      }
      for (let i = 0; i < order.length; i++) {
        await client.query('UPDATE campaign_images SET position=$2 WHERE id=$1 AND campaign_id=$3', [order[i], i, campaignId]);
      }
    }
    for (const [id, alt] of Object.entries(captions || {})) {
      if (!ids.has(id)) throw ApiError.badRequest('Unknown image');
      await client.query('UPDATE campaign_images SET alt_text=$2 WHERE id=$1 AND campaign_id=$3', [id, alt, campaignId]);
    }
    await syncCover(campaignId, client);
  });
  return (await listRows(campaignId)).map(view);
}
