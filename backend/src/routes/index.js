// API router aggregator. Feature routers are mounted here as phases land.
import { Router } from 'express';
import healthRoutes from './health.routes.js';
import authRoutes from './auth.routes.js';
import campaignRoutes from './campaign.routes.js';
import { donationRouter, paymentRouter } from './donation.routes.js';
import adminRoutes from './admin.routes.js';
import { verifyRouter } from './document.routes.js';
import explorerRoutes from './explorer.routes.js';
import { publicKeySet, signingEnabled } from '../utils/signing.js';

const router = Router();

router.use(healthRoutes);
router.use('/auth', authRoutes);
router.use('/campaigns', campaignRoutes);
router.use('/donations', donationRouter);
router.use('/payments', paymentRouter);
router.use('/admin', adminRoutes);
router.use('/verify', verifyRouter);
router.use('/explorer', explorerRoutes);
// Public signing keys (for offline receipt verification).
router.get('/keys', (_req, res) => {
  if (!signingEnabled()) return res.status(503).json({ error: 'Receipt signing is not configured' });
  res.set('Cache-Control', 'public, max-age=3600').json(publicKeySet());
});
router.get('/', (_req, res) =>
  res.json({
    name: 'FundTrace API',
    version: '0.4.0',
    endpoints: [
      '/api/healthz', '/api/readyz',
      '/api/auth/{register,login,refresh,logout,me}',
      '/api/campaigns (GET list, POST create)',
      '/api/campaigns/{mine,pending}',
      '/api/campaigns/:id (GET, PATCH)',
      '/api/campaigns/:id/{submit,approve,reject}',
      '/api/campaigns/:id/donations (GET list, POST create order)',
      '/api/donations/{verify,mine}', '/api/donations/:id/proof',
      '/api/payments/webhook',
      '/api/campaigns/:id/milestones (GET, POST) + /:mid (PATCH, DELETE) + /:mid/{evidence,submit,review,release}',
      '/api/explorer/{summary,blocks,blocks/:n,tx/:txId,campaigns/:id/timeline}',
      '/api/admin/{milestones/queue,releases/pending,releases/:rid/confirm,releases/:rid/cancel,chain/status,chain/retry}',
    ],
  }),
);

export default router;
