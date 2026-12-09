// /api/campaigns/:id/milestones — planning (creator), evidence + submission (creator), review (administrator),
// fund releases (two different administrators, both with a fresh re-authentication).
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error.js';
import { requireAuth, requireRole, optionalAuth, requireRecentAuth } from '../middleware/auth.js';
import { config } from '../config/env.js';
import * as milestones from '../services/milestone.service.js';
import * as releases from '../services/release.service.js';
import * as docs from '../services/document.service.js';
import { singleFile, docMeta } from './document.routes.js';

const limiter = (windowMs, max) => rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false, skip: () => config.env === 'test' });
const uuid = z.string().uuid();
const rupees = z.coerce.number().int('Use whole rupees').positive('Must be greater than 0').max(100_00_00_000);

const planSchema = z.object({
  title: z.string().trim().min(3).max(140),
  description: z.string().trim().max(2000).optional(),
  target_amount: rupees,
});
const planUpdateSchema = planSchema.partial().refine((o) => Object.keys(o).length > 0, 'Provide at least one field to update');
const submitSchema = z.object({ note: z.string().trim().min(10, 'Explain what was achieved (10+ characters)').max(2000) });
const reviewSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  comment: z.string().trim().max(1000).optional(),
}).refine((o) => o.decision === 'approved' || (o.comment && o.comment.length >= 5), { message: 'Give a reason (5+ characters) when rejecting', path: ['comment'] });
export const releaseSchema = z.object({
  amount: rupees,
  method: z.enum(['bank_transfer', 'upi', 'payout_api']),
  // UTR / payout id: letters, digits and dashes only
  reference: z.string().trim().regex(/^[A-Za-z0-9-]{6,64}$/, 'The payout reference is 6–64 letters, digits or dashes'),
});

const router = Router({ mergeParams: true });
const mid = (req) => uuid.parse(req.params.mid);
const cid = (req) => uuid.parse(req.params.id);

router.get('/', optionalAuth, asyncHandler(async (req, res) => {
  res.json(await milestones.list(cid(req), req.user || null));
}));

router.post('/', requireAuth, requireRole('campaign_creator'), asyncHandler(async (req, res) => {
  res.status(201).json({ milestone: await milestones.create(cid(req), req.user, planSchema.parse(req.body)) });
}));
router.patch('/:mid', requireAuth, requireRole('campaign_creator'), asyncHandler(async (req, res) => {
  res.json({ milestone: await milestones.update(cid(req), mid(req), req.user, planUpdateSchema.parse(req.body)) });
}));
router.delete('/:mid', requireAuth, requireRole('campaign_creator'), asyncHandler(async (req, res) => {
  await milestones.remove(cid(req), mid(req), req.user);
  res.status(204).end();
}));

router.post('/:mid/evidence', limiter(60 * 60 * 1000, 30), requireAuth, requireRole('campaign_creator'), singleFile, asyncHandler(async (req, res) => {
  const meta = docMeta.parse(req.body || {});
  res.status(201).json({ document: await docs.upload(cid(req), req.user, req.file, meta, { ip: req.ip }, { milestoneId: mid(req) }) });
}));

router.post('/:mid/submit', limiter(60 * 60 * 1000, 20), requireAuth, requireRole('campaign_creator'), asyncHandler(async (req, res) => {
  res.json({ milestone: await milestones.submit(cid(req), mid(req), req.user, submitSchema.parse(req.body), { ip: req.ip }) });
}));

router.post('/:mid/review', requireAuth, requireRole('administrator'), asyncHandler(async (req, res) => {
  res.json({ milestone: await milestones.review(cid(req), mid(req), req.user, reviewSchema.parse(req.body), { ip: req.ip }) });
}));

// Maker: record the payout reference. Checker (a different admin) confirms via /api/admin/releases/:rid/confirm.
router.post('/:mid/release', requireAuth, requireRole('administrator'), requireRecentAuth, asyncHandler(async (req, res) => {
  res.status(201).json({ release: await releases.request(cid(req), mid(req), req.user, releaseSchema.parse(req.body), { ip: req.ip }) });
}));

export default router;
