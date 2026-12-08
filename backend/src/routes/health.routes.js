import { Router } from 'express';
import { asyncHandler } from '../middleware/error.js';
import { healthCheck } from '../db/pool.js';
import { config } from '../config/env.js';

const router = Router();

// Liveness — process is up.
router.get('/healthz', (_req, res) => res.json({ status: 'ok', ts: new Date().toISOString() }));

// Readiness — dependencies reachable.
router.get(
  '/readyz',
  asyncHandler(async (_req, res) => {
    let db = false;
    try {
      db = await healthCheck();
    } catch {
      db = false;
    }
    res.status(db ? 200 : 503).json({
      status: db ? 'ready' : 'degraded',
      checks: { database: db, fabric: config.fabric.enabled ? 'configured' : 'disabled' },
    });
  }),
);

export default router;
