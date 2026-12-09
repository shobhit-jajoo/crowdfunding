import { Router } from 'express';
import * as c from '../controllers/campaign.controller.js';
import { requireAuth, requireRole, optionalAuth } from '../middleware/auth.js';
import * as d from '../controllers/donation.controller.js';
import { donationCreateLimiter, ledgerReadLimiter } from './donation.routes.js';
import { idempotent } from '../middleware/idempotency.js';
import imageRoutes from './image.routes.js';
import { documentRouter } from './document.routes.js';
import milestoneRoutes from './milestone.routes.js';
import { asyncHandler } from '../middleware/error.js';
import * as analytics from '../services/analytics.service.js';

const router = Router();

// Specific routes BEFORE the /:id catch-all.
router.get('/', optionalAuth, c.listPublic);
router.get('/mine', requireAuth, requireRole('campaign_creator'), c.listMine);
router.get('/pending', requireAuth, requireRole('administrator'), c.pendingQueue);

router.post('/', requireAuth, requireRole('campaign_creator'), c.create);

router.use('/:id/images', imageRoutes);
router.use('/:id/documents', documentRouter);
router.use('/:id/milestones', milestoneRoutes);
router.get('/:id', optionalAuth, c.getOne);
// public for visible campaigns: daily funding history (sums only, no donor data) for the chart
router.get('/:id/analytics', ledgerReadLimiter, optionalAuth, asyncHandler(async (req, res) => {
  res.json(await analytics.campaignHistory(req.params.id, req.user));
}));
router.get('/:id/chain', c.chain); // public: on-chain record (hashes/tx only)
router.get('/:id/verify', ledgerReadLimiter, c.verify); // public: live verification against Fabric
router.patch('/:id', requireAuth, requireRole('campaign_creator'), c.update);
router.post('/:id/submit', requireAuth, requireRole('campaign_creator'), c.submit);
router.post('/:id/approve', requireAuth, requireRole('administrator'), c.approve);
router.post('/:id/reject', requireAuth, requireRole('administrator'), c.reject);
router.get('/:id/donations', d.listForCampaign); // public: captured donations (anonymity respected)
router.post('/:id/donations', donationCreateLimiter, optionalAuth, idempotent(), d.create); // guests may donate
router.post('/:id/anchor/retry', requireAuth, requireRole('administrator'), c.retryAnchor);

export default router;
