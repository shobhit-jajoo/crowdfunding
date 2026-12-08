import { asyncHandler } from '../middleware/error.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';
import { createDonationSchema, verifyDonationSchema } from '../validators/donation.validators.js';
import * as service from '../services/donation.service.js';
import * as razorpay from '../services/razorpay.service.js';
import * as donationModel from '../models/donation.model.js';
import * as webhookEvents from '../models/webhookEvent.model.js';
import * as audit from '../services/audit.service.js';
import { sha256Hex } from '../utils/crypto.js';
import * as receipts from '../services/receipt.service.js';
import { signingEnabled } from '../utils/signing.js';
import * as merkle from '../services/merkle.service.js';
import { z } from 'zod';

export const create = asyncHandler(async (req, res) => {
  const data = createDonationSchema.parse(req.body);
  res.status(201).json(await service.createDonation(req.user || null, req.params.id, data, { ip: req.ip }));
});

export const verify = asyncHandler(async (req, res) => {
  const b = verifyDonationSchema.parse(req.body);
  const out = await service.verifyAndCapture({
      orderId: b.razorpay_order_id,
      paymentId: b.razorpay_payment_id,
      signature: b.razorpay_signature,
    }, { ip: req.ip });
  // The payer gets a signed receipt immediately (guests have no account to fetch it later).
  if (signingEnabled()) out.receipt = await receipts.issueReceipt(out.donation.id, null, { trusted: true });
  res.json(out);
});

export const receipt = asyncHandler(async (req, res) => {
  res.json(await receipts.issueReceipt(req.params.id, req.user));
});

export const listForCampaign = asyncHandler(async (req, res) => {
  res.json({ donations: await service.listForCampaign(req.params.id) });
});

export const mine = asyncHandler(async (req, res) => {
  const rows = await donationModel.listByDonor(req.user.id);
  res.json({
    donations: rows.map((d) => ({
      id: d.id,
      campaign_id: d.campaign_id,
      campaign_title: d.campaign_title,
      amount: Number(d.amount) / 100,
      status: d.status,
      is_anonymous: d.is_anonymous,
      message: d.message,
      captured_at: d.captured_at,
    })),
  });
});

export const proof = asyncHandler(async (req, res) => {
  res.json(await service.getProof(req.params.id));
});

/**
 * Razorpay webhook. Authenticated ONLY by the HMAC signature over the raw body. Returns 200 for any
 * correctly signed event (even ones we ignore) so Razorpay does not retry forever; 400 if unsigned.
 */
export const webhook = asyncHandler(async (req, res) => {
  const signature = req.get('x-razorpay-signature');
  if (!razorpay.verifyWebhookSignature(req.rawBody, signature)) {
    logger.warn('Rejected webhook with missing/invalid signature');
    await audit.record('payment.webhook_signature_invalid', { ip: req.ip });
    throw ApiError.badRequest('Invalid webhook signature');
  }
  const eventId = req.get('x-razorpay-event-id');
  if (!eventId || eventId.length > 100) throw ApiError.badRequest('Missing webhook event id');
  const fresh = await webhookEvents.claim({
    eventId,
    eventType: String(req.body?.event || 'unknown').slice(0, 100),
    payloadHash: sha256Hex(req.rawBody),
  });
  if (!fresh) return res.json({ received: true, duplicate: true });
  let result;
  try {
    result = await service.handleWebhookEvent(req.body);
  } catch (err) {
    await webhookEvents.release(eventId); // let Razorpay's retry reprocess it
    throw err;
  }
  await webhookEvents.setResult(eventId, result.handled ? 'handled' : result.reason);
  res.json({ received: true, ...result });
});

export const retryAnchors = asyncHandler(async (_req, res) => {
  res.json(await service.retryPendingProofs());
});

export const merkleProof = asyncHandler(async (req, res) => {
  res.json(await merkle.getDonationProof(z.string().uuid().parse(req.params.id)));
});
