import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as c from '../controllers/auth.controller.js';
import { requireAuth, requireRecentAuth, sameOriginOnly } from '../middleware/auth.js';
import { requireHuman } from '../middleware/human.js';
import { config } from '../config/env.js';

const router = Router();

// Per-IP limits on credential endpoints (per-ACCOUNT lockout is enforced in the auth service).
const limiter = (windowMs, max, message = 'Too many attempts, please try again later') =>
  rateLimit({ windowMs, max, standardHeaders: true, legacyHeaders: false, message: { error: message }, skip: () => config.env === 'test' });

const loginLimiter = limiter(15 * 60 * 1000, 10);
const registerLimiter = limiter(60 * 60 * 1000, 5, 'Too many sign-ups from this network, please try later');
const mfaLimiter = limiter(15 * 60 * 1000, 10);
const sensitiveLimiter = limiter(15 * 60 * 1000, 20);

router.post('/register', registerLimiter, requireHuman, c.register);
router.post('/login', loginLimiter, requireHuman, c.login);
router.post('/login/mfa', mfaLimiter, c.loginMfa);
// Google sign-in: the Google/Firebase flow is itself bot-resistant, so no Turnstile; rate-limited per IP.
router.post('/google', loginLimiter, c.google);
router.post('/google/link', sensitiveLimiter, requireAuth, requireRecentAuth, c.googleLink);
router.post('/google/unlink', sensitiveLimiter, requireAuth, requireRecentAuth, c.googleUnlink);

// Cookie-authenticated endpoints: CSRF-guarded (SameSite=Strict cookie + same-origin check).
const sessionLimiter = limiter(15 * 60 * 1000, 120);
router.post('/refresh', sessionLimiter, sameOriginOnly, c.refresh);
router.post('/logout', sessionLimiter, sameOriginOnly, c.logout);

router.get('/me', requireAuth, c.me);

// Step-up re-authentication, then high-risk account changes.
router.post('/reauth', sensitiveLimiter, requireAuth, c.reauth);
router.post('/password', sensitiveLimiter, requireAuth, requireRecentAuth, c.changePassword);
router.post('/email', sensitiveLimiter, requireAuth, requireRecentAuth, c.changeEmail);

// MFA (TOTP authenticator apps). Enrolment needs only a session; turning it off / new codes need step-up.
router.post('/mfa/setup', sensitiveLimiter, requireAuth, c.mfaSetup);
router.post('/mfa/enable', mfaLimiter, requireAuth, c.mfaEnable);
router.post('/mfa/disable', sensitiveLimiter, requireAuth, requireRecentAuth, c.mfaDisable);
router.post('/mfa/recovery-codes', sensitiveLimiter, requireAuth, requireRecentAuth, c.mfaRecoveryCodes);

export default router;
