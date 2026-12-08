// Central error + 404 handlers. Keeps error shapes consistent and avoids leaking internals.
import { ZodError } from 'zod';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';

export function notFound(req, res, _next) {
  res.status(404).json({ error: 'Not found', path: req.originalUrl });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  if (err instanceof ZodError) {
    return res.status(400).json({ error: 'Validation failed', details: err.flatten().fieldErrors });
  }
  if (err instanceof ApiError) {
    if (err.status >= 500) logger.error(err);
    return res.status(err.status).json({ error: err.message, ...(err.details ? { details: err.details } : {}) });
  }
  // Postgres invalid_text_representation (e.g. a malformed UUID in the URL) is a client error.
  if (err?.code === '22P02') return res.status(400).json({ error: 'Invalid identifier' });
  logger.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
}

// Wrap async route handlers so rejected promises reach errorHandler.
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
