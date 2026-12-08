// API router aggregator. Feature routers are mounted here as phases land.
import { Router } from 'express';
import healthRoutes from './health.routes.js';

const router = Router();

router.use(healthRoutes);
router.get('/', (_req, res) =>
  res.json({
    name: 'FundTrace API',
    version: '0.1.0',
    docs: '/api',
    endpoints: ['/api/healthz', '/api/readyz'],
  }),
);

// Phase 2+: router.use('/auth', authRoutes); router.use('/campaigns', campaignRoutes); ...

export default router;
