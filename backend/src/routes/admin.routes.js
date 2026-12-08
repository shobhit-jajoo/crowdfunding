// Oversight endpoints. Least privilege: auditors get READ-ONLY oversight; only administrators act.
// Both roles must have MFA enabled (enforced by requireRole).
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import * as audit from '../services/audit.service.js';
import { reconcile } from '../services/reconcile.service.js';
import * as donationModel from '../models/donation.model.js';
import { syncPendingPayments } from '../services/donation.service.js';
import { retryPendingAnchors as retryDocAnchors } from '../services/document.service.js';

const router = Router();
router.use(requireAuth, requireRole('administrator', 'auditor'));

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

export default router;
