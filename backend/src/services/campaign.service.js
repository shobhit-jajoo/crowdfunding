import crypto from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import * as model from '../models/campaign.model.js';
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
  if (!['draft', 'rejected'].includes(c.status)) {
    throw ApiError.conflict(`A campaign in "${c.status}" cannot be submitted`);
  }
  return serialize(await model.setStatus(id, 'pending_approval'));
}

export async function rejectCampaign(id, admin, reason) {
  const c = await loadOr404(id);
  if (c.status !== 'pending_approval') throw ApiError.conflict('Only pending campaigns can be rejected');
  return serialize(await model.setStatus(id, 'rejected', { rejectionReason: reason }));
}

/**
 * Approve a pending campaign. Status is set in the DB first (source of truth). Blockchain anchoring
 * is attached in Milestone 2.3 and must NOT block or roll back a valid DB approval if Fabric is down.
 */
export async function approveCampaign(id, admin) {
  const c = await loadOr404(id);
  if (c.status !== 'pending_approval') throw ApiError.conflict('Only pending campaigns can be approved');
  const updated = await model.setStatus(id, 'active', { approvedBy: admin.id });
  logger.info(`Campaign ${id} approved by ${admin.id}`);
  return serialize(updated);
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
