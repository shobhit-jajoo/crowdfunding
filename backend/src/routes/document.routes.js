// /api/campaigns/:id/documents (mounted by campaign.routes.js) + /api/verify (public verification)
import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error.js';
import { requireAuth, requireRole, optionalAuth } from '../middleware/auth.js';
import { ApiError } from '../utils/ApiError.js';
import { config } from '../config/env.js';
import * as docs from '../services/document.service.js';
import { verifyReceipt } from '../services/receipt.service.js';

const limiter = (windowMs, max) => rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false, skip: () => config.env === 'test' });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.docs.maxBytes, files: 1, fields: 3, fieldSize: 1024, parts: 5 },
});
export function singleFile(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return next(new ApiError(413, `Documents must be ${config.docs.maxBytes / 1024 / 1024} MB or smaller`));
    return next(ApiError.badRequest('Upload one document in the "file" field'));
  });
}

export const docMeta = z.object({
  label: z.string().trim().min(3, 'Describe the document (3+ characters)').max(120),
  doc_type: z.enum(['medical', 'invoice', 'estimate', 'registration', 'photo_evidence', 'report', 'other']).default('other'),
});
const uuid = z.string().uuid();
const sha = z.string().trim().toLowerCase().regex(/^[0-9a-f]{64}$/, 'A SHA-256 hash is 64 hex characters');

export const documentRouter = Router({ mergeParams: true });

documentRouter.get('/', optionalAuth, asyncHandler(async (req, res) => {
  res.json({ documents: await docs.list(req.params.id, req.user || null) });
}));

documentRouter.post('/', limiter(60 * 60 * 1000, 30), requireAuth, requireRole('campaign_creator'), singleFile, asyncHandler(async (req, res) => {
  const m = docMeta.parse(req.body || {});
  res.status(201).json({ document: await docs.upload(req.params.id, req.user, req.file, m, { ip: req.ip }) });
}));

documentRouter.get('/:docId/download', limiter(15 * 60 * 1000, 100), requireAuth, asyncHandler(async (req, res) => {
  const out = await docs.download(req.params.id, uuid.parse(req.params.docId), req.user, { ip: req.ip });
  const safeName = out.filename.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'document';
  res.set({
    'Content-Type': out.mime,
    'Content-Disposition': `attachment; filename="${safeName}"`,
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-SHA256': out.sha256,
    'Cache-Control': 'no-store',
  });
  res.send(out.buffer);
}));

documentRouter.delete('/:docId', requireAuth, requireRole('campaign_creator'), asyncHandler(async (req, res) => {
  await docs.remove(req.params.id, uuid.parse(req.params.docId), req.user, { ip: req.ip });
  res.status(204).end();
}));

export const verifyRouter = Router();
// Public: the browser hashes the file locally and sends only the 64-char hash.
verifyRouter.get('/sha256/:hash', limiter(15 * 60 * 1000, 120), asyncHandler(async (req, res) => {
  res.json(await docs.verifyHash(sha.parse(req.params.hash)));
}));

// Public: check a signed receipt (signature + still matches the record).
const receiptSchema = z.object({
  receipt: z.record(z.string(), z.unknown()),
  signature: z.object({ alg: z.literal('Ed25519'), kid: z.string().max(64), signature: z.string().max(200) }),
});
verifyRouter.post('/receipt', limiter(15 * 60 * 1000, 120), asyncHandler(async (req, res) => {
  res.json(await verifyReceipt(receiptSchema.parse(req.body)));
}));
