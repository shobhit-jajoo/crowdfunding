// /api/explorer — public, read-only view of the Fabric ledger (blocks decoded and hash-checked by the backend).
import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error.js';
import { ledgerReadLimiter } from './donation.routes.js';
import * as explorer from '../services/explorer.service.js';

const router = Router();
router.use(ledgerReadLimiter);

const blockNo = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const listQuery = z.object({ before: blockNo.optional(), limit: z.coerce.number().int().min(1).max(25).default(10) });

router.get('/summary', asyncHandler(async (_req, res) => res.json(await explorer.summary())));
router.get('/blocks', asyncHandler(async (req, res) => res.json(await explorer.listBlocks(listQuery.parse(req.query)))));
router.get('/blocks/:n', asyncHandler(async (req, res) => res.json(await explorer.getBlockDetail(blockNo.parse(req.params.n)))));
router.get('/tx/:txId', asyncHandler(async (req, res) => {
  res.json(await explorer.findTransaction(z.string().regex(/^[0-9a-f]{64}$/, 'A transaction id is 64 hex characters').parse(req.params.txId)));
}));
router.get('/campaigns/:id/timeline', asyncHandler(async (req, res) => {
  res.json(await explorer.campaignTimeline(z.string().uuid().parse(req.params.id)));
}));

export default router;
