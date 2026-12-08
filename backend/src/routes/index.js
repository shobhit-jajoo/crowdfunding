// API router aggregator. Feature routers are mounted here as phases land.
import { Router } from 'express';
import healthRoutes from './health.routes.js';
import authRoutes from './auth.routes.js';
import campaignRoutes from './campaign.routes.js';

const router = Router();

router.use(healthRoutes);
router.use('/auth', authRoutes);
router.use('/campaigns', campaignRoutes);
router.get('/', (_req, res) =>
  res.json({
    name: 'FundTrace API',
    version: '0.2.0',
    endpoints: [
      '/api/healthz', '/api/readyz',
      '/api/auth/{register,login,me}',
      '/api/campaigns (GET list, POST create)',
      '/api/campaigns/{mine,pending}',
      '/api/campaigns/:id (GET, PATCH)',
      '/api/campaigns/:id/{submit,approve,reject}',
    ],
  }),
);

export default router;
