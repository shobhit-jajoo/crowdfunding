import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as authController from '../controllers/auth.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { config } from '../config/env.js';

const router = Router();

// Tighter limit on credential endpoints to blunt brute-force / spam.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts, please try again later' },
  skip: () => config.env === 'test',
});

router.post('/register', authLimiter, authController.register);
router.post('/login', authLimiter, authController.login);
router.post('/refresh', authController.refresh); // uses the httpOnly cookie, not the access token
router.post('/logout', authController.logout);
router.get('/me', requireAuth, authController.me);

export default router;
