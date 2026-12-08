import { asyncHandler } from '../middleware/error.js';
import {
  createCampaignSchema, updateCampaignSchema, rejectSchema, listQuerySchema,
} from '../validators/campaign.validators.js';
import * as service from '../services/campaign.service.js';
import * as audit from '../services/audit.service.js';

export const create = asyncHandler(async (req, res) => {
  const data = createCampaignSchema.parse(req.body);
  res.status(201).json({ campaign: await service.createCampaign(req.user, data) });
});

export const update = asyncHandler(async (req, res) => {
  const data = updateCampaignSchema.parse(req.body);
  res.json({ campaign: await service.updateCampaign(req.params.id, req.user, data) });
});

export const getOne = asyncHandler(async (req, res) => {
  res.json({ campaign: await service.getCampaign(req.params.id, req.user || null) });
});

export const listPublic = asyncHandler(async (req, res) => {
  const q = listQuerySchema.parse(req.query);
  res.json({ campaigns: await service.listPublic(q) });
});

export const listMine = asyncHandler(async (req, res) => {
  res.json({ campaigns: await service.listMine(req.user) });
});

export const submit = asyncHandler(async (req, res) => {
  res.json({ campaign: await service.submitForApproval(req.params.id, req.user) });
});

export const pendingQueue = asyncHandler(async (_req, res) => {
  res.json({ campaigns: await service.listPendingQueue() });
});

export const approve = asyncHandler(async (req, res) => {
  const campaign = await service.approveCampaign(req.params.id, req.user);
  await audit.record('campaign.approve', { actorId: req.user.id, entityType: 'campaign', entityId: campaign.id, ip: req.ip });
  res.json({ campaign });
});

export const reject = asyncHandler(async (req, res) => {
  const { reason } = rejectSchema.parse(req.body);
  const campaign = await service.rejectCampaign(req.params.id, req.user, reason);
  await audit.record('campaign.reject', { actorId: req.user.id, entityType: 'campaign', entityId: campaign.id, metadata: { reason }, ip: req.ip });
  res.json({ campaign });
});

// On-chain record + verification (public — only non-sensitive hashes/metadata are exposed).
export const chain = asyncHandler(async (req, res) => {
  res.json({ record: await service.getChainRecord(req.params.id) });
});

export const verify = asyncHandler(async (req, res) => {
  res.json(await service.verifyCampaign(req.params.id));
});

export const retryAnchor = asyncHandler(async (req, res) => {
  const record = await service.retryAnchor(req.params.id);
  await audit.record('chain.anchor_retry', { actorId: req.user.id, entityType: 'campaign', entityId: req.params.id, ip: req.ip });
  res.json({ record });
});
