import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import * as d from '../controllers/donation.controller.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { config } from '../config/env.js';
import * as razorpay from '../services/razorpay.service.js';

const testSkip = () => config.env === 'test';

// Order creation hits the payment provider — keep it tight per client.
export const donationCreateLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  skip: testSkip,
});

// Public endpoints that query the Fabric peers: cap per client so anonymous traffic cannot be
// amplified into load on the blockchain network.
export const ledgerReadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many verification requests, please try again later' },
  skip: testSkip,
});
const verifyLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  skip: testSkip,
});

export const donationRouter = Router();
donationRouter.post('/verify', verifyLimiter, d.verify); // signature-authenticated checkout callback
donationRouter.get('/mine', requireAuth, d.mine);
donationRouter.post('/anchor/retry', requireAuth, requireRole('administrator'), d.retryAnchors);
donationRouter.get('/:id/proof', ledgerReadLimiter, d.proof); // public integrity check (reads Fabric)
donationRouter.get('/:id/receipt', requireAuth, d.receipt); // donor or staff
donationRouter.get('/:id/merkle-proof', ledgerReadLimiter, d.merkleProof); // public inclusion proof (reads Fabric)

export const paymentRouter = Router();
paymentRouter.post('/webhook', d.webhook); // HMAC-authenticated (Razorpay)
// Public, non-sensitive: lets the UI say whether donations are on and whether this is the sandbox.
paymentRouter.get('/config', (_req, res) => {
  res.json({
    enabled: razorpay.isConfigured(),
    test_mode: razorpay.isConfigured() && String(config.razorpay.keyId).startsWith('rzp_test_'),
  });
});
