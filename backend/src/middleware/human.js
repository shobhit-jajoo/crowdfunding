// Bot protection via Cloudflare Turnstile (privacy-friendly CAPTCHA alternative).
// Enabled when TURNSTILE_SECRET_KEY is set (mandatory in production, see config). The client sends
// the widget token as `captcha_token`; it is verified server-side, bound to the client IP.
import { config } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';

const VERIFY_URL = process.env.TURNSTILE_VERIFY_URL || 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export async function requireHuman(req, _res, next) {
  const secret = config.security.turnstileSecret;
  if (!secret) return next();
  const token = req.body?.captcha_token;
  if (typeof token !== 'string' || !token || token.length > 2048) {
    return next(new ApiError(400, 'Please complete the human check', { code: 'CAPTCHA_REQUIRED' }));
  }
  try {
    const res = await fetch(VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token, remoteip: req.ip || '' }),
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json();
    if (!data.success) return next(new ApiError(400, 'Human check failed, please retry', { code: 'CAPTCHA_FAILED' }));
    next();
  } catch (e) {
    // Fail CLOSED: if we can't verify, we don't let the request through.
    logger.error(`Turnstile verification error: ${e.message}`);
    next(new ApiError(503, 'Human check is temporarily unavailable, please retry'));
  }
}
