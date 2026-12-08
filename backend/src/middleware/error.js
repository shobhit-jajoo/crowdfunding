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
  // body-parser errors (malformed JSON, payload too large, bad charset) are client errors.
  if (err?.type?.startsWith?.('entity.') || err?.type === 'charset.unsupported' || err?.type === 'encoding.unsupported') {
    const status = err.status === 413 ? 413 : 400;
    return res.status(status).json({ error: status === 413 ? 'Request body too large' : 'Malformed request body' });
  }
  // Library HTTP errors (e.g. static file 404/403) carry a safe 4xx status — honour it, generic message.
  const libStatus = err?.status ?? err?.statusCode;
  if (Number.isInteger(libStatus) && libStatus >= 400 && libStatus < 500) {
    return res.status(libStatus).json({ error: libStatus === 404 ? 'Not found' : 'Request rejected' });
  }
  // Postgres invalid_text_representation (e.g. a malformed UUID in the URL) is a client error.
  if (err?.code === '22P02') return res.status(400).json({ error: 'Invalid identifier' });
  logger.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
}

// Wrap async route handlers so rejected promises reach errorHandler.
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
