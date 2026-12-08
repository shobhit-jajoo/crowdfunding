import { Router } from 'express';
import * as c from '../controllers/campaign.controller.js';
import { requireAuth, requireRole, optionalAuth } from '../middleware/auth.js';

const router = Router();

// Specific routes BEFORE the /:id catch-all.
router.get('/', optionalAuth, c.listPublic);
router.get('/mine', requireAuth, requireRole('campaign_creator'), c.listMine);
router.get('/pending', requireAuth, requireRole('administrator'), c.pendingQueue);

router.post('/', requireAuth, requireRole('campaign_creator'), c.create);

router.get('/:id', optionalAuth, c.getOne);
router.patch('/:id', requireAuth, requireRole('campaign_creator'), c.update);
router.post('/:id/submit', requireAuth, requireRole('campaign_creator'), c.submit);
router.post('/:id/approve', requireAuth, requireRole('administrator'), c.approve);
router.post('/:id/reject', requireAuth, requireRole('administrator'), c.reject);

export default router;
