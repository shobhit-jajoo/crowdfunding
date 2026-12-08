// /api/campaigns/:id/images — mounted by campaign.routes.js
import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asyncHandler } from '../middleware/error.js';
import { requireAuth, requireRole, optionalAuth } from '../middleware/auth.js';
import { ApiError } from '../utils/ApiError.js';
import { config } from '../config/env.js';
import * as images from '../services/image.service.js';

const router = Router({ mergeParams: true });

// In-memory, single file, hard byte cap — the file is decoded/re-encoded before anything is stored.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.media.maxBytes, files: 1, fields: 2, fieldSize: 1024, parts: 4 },
});
function singleImage(req, res, next) {
  upload.single('image')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return next(new ApiError(413, `Images must be ${config.media.maxBytes / 1024 / 1024} MB or smaller`));
    return next(ApiError.badRequest('Upload one image in the "image" field'));
  });
}

const uploadLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false, skip: () => config.env === 'test' });

const alt = z.string().trim().max(200);
const uuid = z.string().uuid();
const updateSchema = z.object({
  order: z.array(uuid).max(20).optional(),
  captions: z.record(uuid, alt).optional(),
}).refine((d) => d.order || d.captions, 'Nothing to update');

router.get('/', optionalAuth, asyncHandler(async (req, res) => {
  res.json({ images: await images.list(req.params.id, req.user || null) });
}));

router.post('/', uploadLimiter, requireAuth, requireRole('campaign_creator'), singleImage, asyncHandler(async (req, res) => {
  const altText = alt.parse(req.body?.alt_text ?? '');
  res.status(201).json({ image: await images.upload(req.params.id, req.user, req.file, altText, { ip: req.ip }) });
}));

router.patch('/', requireAuth, requireRole('campaign_creator'), asyncHandler(async (req, res) => {
  res.json({ images: await images.update(req.params.id, req.user, updateSchema.parse(req.body)) });
}));

router.delete('/:imageId', requireAuth, requireRole('campaign_creator', 'administrator'), asyncHandler(async (req, res) => {
  await images.remove(req.params.id, uuid.parse(req.params.imageId), req.user, { ip: req.ip });
  res.status(204).end();
}));

export default router;
