import { ApiError } from '../utils/ApiError.js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { donationCommitment } from '../utils/crypto.js';
import * as donationModel from '../models/donation.model.js';
import * as campaignModel from '../models/campaign.model.js';
import * as chainRecord from '../models/chainRecord.model.js';
import * as razorpay from './razorpay.service.js';

const toPaise = (rupees) => Math.round(rupees * 100);
const toRupees = (paise) => Number(paise) / 100;

function serialize(d) {
  return {
    id: d.id,
    campaign_id: d.campaign_id,
    amount: toRupees(d.amount),
    currency: d.currency,
    status: d.status,
    is_anonymous: d.is_anonymous,
    message: d.message,
    captured_at: d.captured_at,
  };
}

/** Create a Razorpay order and a 'created' donation row. Returns what the checkout needs. */
export async function createDonation(user, campaignId, { amount, message, anonymous }) {
  if (!razorpay.isConfigured()) throw new ApiError(503, 'Payments are not configured yet');
  const campaign = await campaignModel.getById(campaignId);
  if (!campaign) throw ApiError.notFound('Campaign not found');
  if (!['active', 'approved'].includes(campaign.status)) {
    throw ApiError.conflict('This campaign is not currently accepting donations');
  }
  if (campaign.deadline && new Date(campaign.deadline).getTime() < Date.now()) {
    throw ApiError.conflict('This campaign has passed its deadline');
  }
  if (user && user.id === campaign.creator_id) {
    throw ApiError.forbidden('Creators cannot donate to their own campaign');
  }
  const amountPaise = toPaise(amount);
  const order = await razorpay.createOrder({
    amountPaise,
    receipt: `cmp_${campaignId.slice(0, 8)}_${Date.now()}`,
    notes: { campaignId },
  });
  const donation = await donationModel.insertCreated({
    campaignId,
    donorId: user?.id,
    amountPaise,
    orderId: order.id,
    isAnonymous: Boolean(anonymous),
    message,
  });
  return {
    donation_id: donation.id,
    key_id: config.razorpay.keyId,
    order: { id: order.id, amount: amountPaise, currency: 'INR' },
    campaign: { id: campaign.id, title: campaign.title },
  };
}

// Compute + store the cryptographic proof for a freshly captured donation. It is anchored on Fabric
// once the donation-proof chaincode function lands (Phase 5); until then the record stays 'pending'.
async function recordProof(donation) {
  const { hash } = donationCommitment(donation);
  await chainRecord.insertPending({
    recordType: 'donation_proof',
    campaignId: donation.campaign_id,
    donationId: donation.id,
    payloadHash: hash,
    channel: config.fabric.channel,
    chaincode: config.fabric.chaincode,
  });
  logger.info(`Donation ${donation.id} captured; proof ${hash.slice(0, 12)}… recorded`);
  return hash;
}

/**
 * Verify the checkout callback signature and capture the payment (idempotent).
 * A bad signature changes nothing — otherwise anyone who knows an order id could fail a donation.
 */
export async function verifyAndCapture({ orderId, paymentId, signature }) {
  if (!razorpay.verifyPaymentSignature({ orderId, paymentId, signature })) {
    throw ApiError.badRequest('Payment signature verification failed');
  }
  const result = await donationModel.capture({ orderId, paymentId, signature });
  if (result.notFound) throw ApiError.notFound('Donation not found for this order');
  if (!result.alreadyCaptured) await recordProof(result.donation);
  return { status: 'captured', donation: serialize(result.donation) };
}

/** Handle a signature-verified Razorpay webhook event (authoritative, server-side). Idempotent. */
export async function handleWebhookEvent(event) {
  const type = event?.event;
  const payment = event?.payload?.payment?.entity;
  if (type === 'payment.captured' && payment?.order_id && payment?.id) {
    if (payment.currency !== 'INR') {
      logger.warn(`Webhook payment ${payment.id}: unexpected currency ${payment.currency}; ignored`);
      return { handled: false, reason: 'currency' };
    }
    const result = await donationModel.capture({
      orderId: payment.order_id,
      paymentId: payment.id,
      signature: null,
      expectedAmountPaise: payment.amount,
    });
    if (result.notFound) {
      logger.warn(`Webhook payment.captured for unknown order ${payment.order_id}`);
      return { handled: false, reason: 'unknown_order' };
    }
    if (result.amountMismatch) {
      logger.error(`Webhook payment ${payment.id}: amount ${payment.amount} ≠ order amount; NOT captured`);
      return { handled: false, reason: 'amount_mismatch' };
    }
    if (!result.alreadyCaptured) await recordProof(result.donation);
    return { handled: true };
  }
  if (type === 'payment.failed' && payment?.order_id) {
    await donationModel.markFailed(payment.order_id);
    return { handled: true };
  }
  return { handled: false, reason: 'ignored_event' };
}

export async function listForCampaign(campaignId) {
  return (await donationModel.listCapturedByCampaign(campaignId)).map((d) => ({
    id: d.id,
    amount: toRupees(d.amount),
    donor_name: d.donor_name,
    is_anonymous: d.is_anonymous,
    message: d.message,
    captured_at: d.captured_at,
  }));
}

/**
 * Public integrity check for a donation: recompute its commitment from the current DB row and
 * compare with the hash recorded at capture time. Any later edit to the donation makes this fail.
 * (On-chain comparison is added when donation proofs are anchored on Fabric — Phase 5.)
 */
export async function getProof(donationId) {
  const donation = await donationModel.findById(donationId);
  if (!donation || donation.status !== 'captured') throw ApiError.notFound('Captured donation not found');
  const record = await chainRecord.getForDonation(donationId);
  if (!record) throw ApiError.notFound('No proof recorded for this donation');
  const { hash, payload } = donationCommitment(donation);
  return {
    donation_id: donation.id,
    payload,
    recorded_hash: record.payload_sha256,
    recomputed_hash: hash,
    matches_record: hash === record.payload_sha256,
    chain: {
      status: record.commit_status,
      tx_id: record.fabric_tx_id,
      block_number: record.block_number,
      committed_at: record.committed_at,
    },
  };
}
