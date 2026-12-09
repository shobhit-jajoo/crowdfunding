// Oversight endpoints. Least privilege: auditors get READ-ONLY oversight; only administrators act.
// Both roles must have MFA enabled (enforced by requireRole).
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error.js';
import { requireAuth, requireRole, requireRecentAuth } from '../middleware/auth.js';
import * as audit from '../services/audit.service.js';
import { reconcile } from '../services/reconcile.service.js';
import * as donationModel from '../models/donation.model.js';
import { syncPendingPayments } from '../services/donation.service.js';
import { retryPendingAnchors as retryDocAnchors } from '../services/document.service.js';
import * as merkle from '../services/merkle.service.js';
import * as auditAnchor from '../services/auditAnchor.service.js';
import * as milestones from '../services/milestone.service.js';
import * as releases from '../services/release.service.js';
import * as chainSync from '../services/chainSync.service.js';
import * as refunds from '../services/refund.service.js';
import * as analytics from '../services/analytics.service.js';

const router = Router();
router.use(requireAuth, requireRole('administrator', 'auditor'));

// Platform charts (admin + auditor, read-only): totals, daily donations, category split, campaign status.
router.get('/analytics', asyncHandler(async (req, res) => {
  const { days } = z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }).parse(req.query);
  res.json(await analytics.platformOverview(days));
}));

const auditQuery = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  action: z.string().regex(/^[a-z_.]{1,60}$/).optional(),
});

router.get('/audit', asyncHandler(async (req, res) => {
  const q = auditQuery.parse(req.query);
  res.json({ entries: await audit.list(q) });
}));

router.get('/audit/verify', asyncHandler(async (_req, res) => {
  res.json(await audit.verifyChain());
}));

// Audit-log head anchors (signed on Fabric by the Independent Auditor org): list + independent check.
router.get('/audit/anchors', asyncHandler(async (req, res) => {
  const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) }).parse(req.query);
  res.json(await auditAnchor.verifyAnchors({ limit }));
}));
// Auditors may trigger an anchor: it adds external evidence and changes no business data.
router.post('/audit/anchor', asyncHandler(async (req, res) => {
  const result = await auditAnchor.anchorAuditHead({ actorId: req.user.id });
  await audit.record('chain.audit_anchor_manual', { actorId: req.user.id, metadata: { anchored: result.anchored, reason: result.reason ?? null }, ip: req.ip });
  res.json(result);
}));

router.get('/reconcile', asyncHandler(async (req, res) => {
  res.json(await reconcile({ actorId: req.user.id }));
}));

router.get('/donations/flagged', asyncHandler(async (_req, res) => {
  const rows = await donationModel.listFlagged();
  res.json({
    donations: rows.map((d) => ({ ...d, amount: Number(d.amount) / 100 })),
  });
}));

// Administrators only (auditors stay read-only): pull payment status from Razorpay now.
router.post('/payments/sync', requireRole('administrator'), asyncHandler(async (req, res) => {
  const result = await syncPendingPayments({ minAgeSeconds: 0 });
  await audit.record('payment.sync_manual', { actorId: req.user.id, metadata: result, ip: req.ip });
  res.json(result);
}));

router.post('/documents/anchor/retry', requireRole('administrator'), asyncHandler(async (req, res) => {
  const result = await retryDocAnchors();
  await audit.record('chain.document_anchor_retry', { actorId: req.user.id, metadata: result, ip: req.ip });
  res.json(result);
}));

// Batch unbatched donation proofs into a Merkle tree and anchor its root (also runs on a schedule).
router.post('/merkle/batch', requireRole('administrator'), asyncHandler(async (req, res) => {
  res.json(await merkle.createBatch({ actorId: req.user.id }));
}));
router.post('/merkle/anchor/retry', requireRole('administrator'), asyncHandler(async (_req, res) => {
  res.json(await merkle.retryAnchors());
}));

// ---------------------------------------------------------------- milestones & fund releases (Phase 7)
router.get('/milestones/queue', asyncHandler(async (_req, res) => {
  res.json({ milestones: await milestones.reviewQueue() });
}));
router.get('/releases/pending', asyncHandler(async (_req, res) => {
  res.json({ releases: await releases.pending() });
}));
const rid = (req) => z.string().uuid().parse(req.params.rid);
// Checker: a DIFFERENT administrator than the one who recorded the payout (service + DB CHECK enforce it).
router.post('/releases/:rid/confirm', requireRole('administrator'), requireRecentAuth, asyncHandler(async (req, res) => {
  res.json({ release: await releases.confirm(rid(req), req.user, { ip: req.ip }) });
}));
router.post('/releases/:rid/cancel', requireRole('administrator'), requireRecentAuth, asyncHandler(async (req, res) => {
  res.json({ release: await releases.cancel(rid(req), req.user, { ip: req.ip }) });
}));

// ---------------------------------------------------------------- refunds (Phase 8)
// Full refund to the donor's original payment method. Administrator + fresh re-authentication.
router.post('/donations/:did/refund', requireRole('administrator'), requireRecentAuth, asyncHandler(async (req, res) => {
  const { reason } = z.object({ reason: z.string().trim().min(5, 'Give a reason (5+ characters)').max(500) }).parse(req.body || {});
  res.json({ refund: await refunds.refund(z.string().uuid().parse(req.params.did), req.user, { reason }, { ip: req.ip }) });
}));

// ---------------------------------------------------------------- blockchain sync health (Phase 6)
router.get('/chain/status', asyncHandler(async (_req, res) => {
  res.json(await chainSync.status());
}));
router.post('/chain/retry', requireRole('administrator'), asyncHandler(async (req, res) => {
  const result = await chainSync.retryBacklog({ limit: 200 });
  await audit.record('chain.retry_manual', { actorId: req.user.id, metadata: result, ip: req.ip });
  res.json(result);
}));

export default router;
