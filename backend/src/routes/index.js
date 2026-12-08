// API router aggregator. Feature routers are mounted here as phases land.
import { Router } from 'express';
import healthRoutes from './health.routes.js';
import authRoutes from './auth.routes.js';

const router = Router();

router.use(healthRoutes);
router.use('/auth', authRoutes);
router.get('/', (_req, res) =>
  res.json({
    name: 'FundTrace API',
    version: '0.2.0',
    endpoints: ['/api/healthz', '/api/readyz', '/api/auth/register', '/api/auth/login', '/api/auth/me'],
  }),
);

// Phase 2 (cont.): router.use('/campaigns', campaignRoutes); ...

export default router;
