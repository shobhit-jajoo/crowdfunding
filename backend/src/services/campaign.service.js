import crypto from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import * as model from '../models/campaign.model.js';
import * as chainRecord from '../models/chainRecord.model.js';
import * as fabric from '../fabric/fabricService.js';
import { campaignCommitment } from '../utils/crypto.js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';

const PUBLIC_STATUSES = ['active', 'approved', 'completed'];

function slugify(title) {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `${base || 'campaign'}-${crypto.randomBytes(3).toString('hex')}`;
}

// paise <-> rupees at the API boundary (DB stores paise).
const toPaise = (rupees) => Math.round(rupees * 100);
export function serialize(c) {
  if (!c) return null;
  return {
    id: c.id,
    creator: { id: c.creator_id, name: c.creator_name },
    title: c.title,
    slug: c.slug,
    summary: c.summary,
    description: c.description,
    category: c.category,
    goal_amount: Math.round(Number(c.goal_amount) / 100),
    raised_amount: Math.round(Number(c.raised_amount) / 100),
    cover_image_url: c.cover_image_url,
    status: c.status,
    deadline: c.deadline,
    approved_at: c.approved_at,
    rejection_reason: c.rejection_reason,
    created_at: c.created_at,
    updated_at: c.updated_at,
  };
}

export async function createCampaign(user, data) {
  let slug = slugify(data.title);
  if (await model.slugExists(slug)) slug = slugify(data.title); // one retry; random suffix makes collisions rare
  const campaign = await model.insertCampaign({
    creatorId: user.id,
    title: data.title,
    slug,
    summary: data.summary,
    description: data.description,
    category: data.category,
    goalAmountPaise: toPaise(data.goal_amount),
    deadline: data.deadline,
  });
  return serialize(campaign);
}

async function loadOr404(id) {
  const c = await model.getById(id);
  if (!c) throw ApiError.notFound('Campaign not found');
  return c;
}

export async function getCampaign(idOrNull, requester) {
  const c = await loadOr404(idOrNull);
  const isPublic = PUBLIC_STATUSES.includes(c.status);
  const isOwner = requester && requester.id === c.creator_id;
  const isStaff = requester && ['administrator', 'auditor'].includes(requester.role);
  if (!isPublic && !isOwner && !isStaff) throw ApiError.notFound('Campaign not found');
  return serialize(c);
}

export async function updateCampaign(id, user, data) {
  const c = await loadOr404(id);
  if (c.creator_id !== user.id) throw ApiError.forbidden('You can only edit your own campaigns');
  if (!['draft', 'rejected'].includes(c.status)) {
    throw ApiError.conflict(`A campaign in "${c.status}" cannot be edited`);
  }
  const fields = {
    title: data.title, summary: data.summary, description: data.description,
    category: data.category, deadline: data.deadline,
    goalAmountPaise: data.goal_amount !== undefined ? toPaise(data.goal_amount) : undefined,
  };
  return serialize(await model.updateCampaignFields(id, fields));
}

export async function submitForApproval(id, user) {
  const c = await loadOr404(id);
  if (c.creator_id !== user.id) throw ApiError.forbidden('You can only submit your own campaigns');
  if (!user.email_verified_at) {
    throw new ApiError(403, 'Confirm your email address before submitting a campaign for review (see Account security)', { code: 'EMAIL_UNVERIFIED' });
  }
  if (!['draft', 'rejected'].includes(c.status)) {
    throw ApiError.conflict(`A campaign in "${c.status}" cannot be submitted`);
  }
  const { assertPlanComplete } = await import('./milestone.service.js');
  await assertPlanComplete(c); // if milestones are planned they must add up to the goal
  return serialize(await model.setStatus(id, 'pending_approval'));
}

export async function rejectCampaign(id, admin, reason) {
  const c = await loadOr404(id);
  if (c.status !== 'pending_approval') throw ApiError.conflict('Only pending campaigns can be rejected');
  return serialize(await model.setStatus(id, 'rejected', { rejectionReason: reason }));
}

/**
 * Approve a pending campaign. The DB is the source of truth: status is set first, then we attempt to
 * anchor a commitment on Fabric. Anchoring is best-effort — if the blockchain is down, the approval
 * still stands and the chain record is left 'pending'/'failed' for later retry.
 */
export async function approveCampaign(id, admin) {
  const c = await loadOr404(id);
  if (c.status !== 'pending_approval') throw ApiError.conflict('Only pending campaigns can be approved');
  const updated = await model.setStatus(id, 'active', { approvedBy: admin.id });
  logger.info(`Campaign ${id} approved by ${admin.id}`);
  await anchorCampaign(id).catch((e) => logger.error('anchorCampaign unexpected error:', e)); // never throws out
  return serialize(updated);
}

// ---------------- blockchain anchoring & verification ----------------

function chainRecordView(r) {
  if (!r) return null;
  return {
    record_type: r.record_type,
    commit_status: r.commit_status,
    payload_sha256: r.payload_sha256,
    fabric_tx_id: r.fabric_tx_id,
    fabric_channel: r.fabric_channel,
    fabric_chaincode: r.fabric_chaincode,
    signed_by_org: r.fabric_msp_id ?? null,
    block_number: r.block_number != null ? Number(r.block_number) : null,
    committed_at: r.committed_at,
    error: r.error,
    created_at: r.created_at,
  };
}

/**
 * Compute the campaign's commitment, record it in blockchain_records (pending), and try to register
 * it on Fabric. Returns the (updated) chain record. Does not throw on Fabric errors.
 */
export async function anchorCampaign(id) {
  const raw = await loadOr404(id);
  const { hash, payload } = campaignCommitment(raw);
  const record = await chainRecord.insertPending({
    recordType: 'campaign_registered',
    campaignId: id,
    payloadHash: hash,
    channel: config.fabric.channel,
    chaincode: config.fabric.chaincode,
  });

  if (!fabric.isEnabled()) {
    logger.warn(`Fabric disabled — campaign ${id} commitment left pending (hash ${hash.slice(0, 12)}…)`);
    return chainRecordView(record);
  }
  try {
    const { txId, blockNumber, org } = await fabric.registerCampaign(id, hash, {
      category: payload.category,
      goalAmountPaise: payload.goalAmountPaise,
    });
    const done = await chainRecord.markCommitted(record.id, { txId, blockNumber, org });
    logger.info(`Campaign ${id} anchored on-chain: tx=${txId} block=${blockNumber}`);
    return chainRecordView(done);
  } catch (e) {
    const failed = await chainRecord.markFailed(record.id, e.message);
    logger.error(`Anchoring campaign ${id} failed (approval stands): ${e.message}`);
    return chainRecordView(failed);
  }
}

// Only public campaigns expose chain data — otherwise these endpoints would reveal that a draft exists.
async function loadPublicOr404(id) {
  const c = await loadOr404(id);
  if (!PUBLIC_STATUSES.includes(c.status)) throw ApiError.notFound('Campaign not found');
  return c;
}

export async function getChainRecord(id) {
  await loadPublicOr404(id);
  return chainRecordView(await chainRecord.getForCampaign(id, 'campaign_registered'));
}

/**
 * Verify a campaign against the ledger. Re-reads the on-chain commitment and recomputes the hash from
 * the CURRENT DB row, so tampering with the DB (or the chain) makes verification fail. Never claims
 * "verified" unless a live Fabric read matches both the stored and freshly-computed hashes.
 */
export async function verifyCampaign(id) {
  const raw = await loadPublicOr404(id);
  const record = await chainRecord.getForCampaign(id, 'campaign_registered');
  const expected = campaignCommitment(raw).hash;

  if (!record || record.commit_status !== 'committed') {
    return { verified: false, message: 'This campaign is not committed on the blockchain yet.' };
  }
  if (!fabric.isEnabled()) {
    return { verified: false, message: 'Blockchain verification is currently unavailable.' };
  }
  let onchain;
  try {
    onchain = await fabric.readCampaign(id);
  } catch (e) {
    return { verified: false, message: `Could not reach the blockchain to verify: ${e.message}` };
  }
  const verified = onchain.payloadHash === expected && onchain.payloadHash === record.payload_sha256;
  return {
    verified,
    expected_hash: expected,
    onchain_hash: onchain.payloadHash,
    stored_hash: record.payload_sha256,
    tx_id: record.fabric_tx_id,
    block_number: record.block_number != null ? Number(record.block_number) : null,
    message: verified
      ? 'Verified: the campaign record matches its commitment on the Fabric ledger.'
      : 'Mismatch: the campaign data does not match the on-chain commitment.',
  };
}

export async function retryAnchor(id) {
  const raw = await loadOr404(id);
  if (!['active', 'approved', 'completed'].includes(raw.status)) {
    throw ApiError.conflict('Only approved campaigns can be anchored');
  }
  const existing = await chainRecord.getForCampaign(id, 'campaign_registered');
  if (existing && existing.commit_status === 'committed') {
    return chainRecordView(existing); // already on-chain, nothing to do
  }
  return anchorCampaign(id);
}

export async function listPublic(opts) {
  return (await model.listPublic(opts)).map(serialize);
}
export async function listMine(user) {
  return (await model.listByCreator(user.id)).map(serialize);
}
export async function listPendingQueue() {
  return (await model.listByStatus('pending_approval')).map(serialize);
}
