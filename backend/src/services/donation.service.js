import { ApiError } from '../utils/ApiError.js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { donationCommitment } from '../utils/crypto.js';
import * as donationModel from '../models/donation.model.js';
import * as campaignModel from '../models/campaign.model.js';
import * as chainRecord from '../models/chainRecord.model.js';
import * as razorpay from './razorpay.service.js';
import * as fabric from '../fabric/fabricService.js';
import * as audit from './audit.service.js';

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
export async function createDonation(user, campaignId, { amount, message, anonymous }, ctx = {}) {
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

  // Fraud controls (server-side, never trusting the client): hard cap, per-donor velocity, and
  // review flags on large amounts. Per-IP velocity is enforced by the route rate limiter.
  if (amountPaise > config.fraud.maxPaise) {
    throw ApiError.badRequest(`The maximum single donation is ₹${(config.fraud.maxPaise / 100).toLocaleString('en-IN')}`);
  }
  if (user && (await donationModel.countRecentByDonor(user.id)) >= config.fraud.velocityPerHour) {
    await audit.record('donation.velocity_blocked', { actorId: user.id, entityType: 'campaign', entityId: campaignId, ip: ctx.ip });
    throw new ApiError(429, 'Too many donation attempts in the last hour, please try again later');
  }
  const riskFlags = [];
  if (amountPaise >= config.fraud.reviewPaise) riskFlags.push('large_amount');
  if (!user && amountPaise >= config.fraud.reviewPaise / 2) riskFlags.push('large_guest_amount');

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
    riskFlags,
  });
  await audit.record('donation.created', {
    actorId: user?.id, entityType: 'donation', entityId: donation.id,
    metadata: { campaignId, amountPaise, orderId: order.id, guest: !user }, ip: ctx.ip,
  });
  if (riskFlags.length) {
    await audit.record('donation.flagged', { actorId: user?.id, entityType: 'donation', entityId: donation.id, metadata: { riskFlags, amountPaise }, ip: ctx.ip });
  }
  return {
    donation_id: donation.id,
    key_id: config.razorpay.keyId,
    test_mode: String(config.razorpay.keyId).startsWith('rzp_test_'), // sandbox: no real money can move
    order: { id: order.id, amount: amountPaise, currency: 'INR' },
    campaign: { id: campaign.id, title: campaign.title },
  };
}

// Compute + store the cryptographic proof for a freshly captured donation, then anchor it on Fabric
// in the background — a slow or unavailable chain never delays or fails the payment itself.
async function recordProof(donation) {
  const { hash } = donationCommitment(donation);
  const record = await chainRecord.insertPending({
    recordType: 'donation_proof',
    campaignId: donation.campaign_id,
    donationId: donation.id,
    payloadHash: hash,
    channel: config.fabric.channel,
    chaincode: config.fabric.chaincode,
  });
  logger.info(`Donation ${donation.id} captured; proof ${hash.slice(0, 12)}… recorded`);
  await audit.record('donation.captured', {
    entityType: 'donation', entityId: donation.id,
    metadata: { campaignId: donation.campaign_id, amountPaise: Number(donation.amount), paymentId: donation.provider_payment_id },
  });
  anchorProof(record).catch((e) => logger.error('anchorProof unexpected error:', e));
  return hash;
}

/** Submit one donation_proof record to Fabric. Never throws; updates the record's status. */
export async function anchorProof(record) {
  if (!fabric.isEnabled()) return record;
  try {
    const { txId, blockNumber, org } = await fabric.registerDonationProof(
      record.donation_id, record.campaign_id, record.payload_sha256, { kind: 'donation' },
    );
    logger.info(`Donation proof ${record.donation_id} anchored: tx=${txId} block=${blockNumber}`);
    return chainRecord.markCommitted(record.id, { txId, blockNumber, org });
  } catch (e) {
    logger.error(`Anchoring donation proof ${record.donation_id} failed (donation stands): ${e.message}`);
    return chainRecord.markFailed(record.id, e.message);
  }
}

/** Admin/auditor sweep: retry anchoring of pending/failed donation proofs. */
export async function retryPendingProofs(limit = 50) {
  if (!fabric.isEnabled()) throw new ApiError(503, 'Blockchain anchoring is disabled on this server');
  const pending = await chainRecord.listUnanchoredDonationProofs(limit);
  let committed = 0;
  for (const r of pending) {
    const out = await anchorProof(r);
    if (out?.commit_status === 'committed') committed += 1;
  }
  return { attempted: pending.length, committed, failed: pending.length - committed };
}

/**
 * Verify the checkout callback signature and capture the payment (idempotent).
 * A bad signature changes nothing — otherwise anyone who knows an order id could fail a donation.
 */
export async function verifyAndCapture({ orderId, paymentId, signature }, ctx = {}) {
  if (!razorpay.verifyPaymentSignature({ orderId, paymentId, signature })) {
    await audit.record('payment.signature_invalid', { metadata: { orderId: String(orderId).slice(0, 64) }, ip: ctx.ip });
    throw ApiError.badRequest('Payment signature verification failed');
  }
  await ensureCapturedAtProvider(orderId, paymentId);
  const result = await donationModel.capture({ orderId, paymentId, signature });
  if (result.notFound) throw ApiError.notFound('Donation not found for this order');
  if (!result.alreadyCaptured) await recordProof(result.donation);
  return { status: 'captured', donation: serialize(result.donation) };
}

/**
 * If the Razorpay account doesn't auto-capture, a signed payment may only be "authorized" — Razorpay
 * would auto-refund it after a few days. Capture it at the provider first. Best-effort: if Razorpay is
 * unreachable the signature still proves payment, and the sync job retries the provider-side capture.
 */
async function ensureCapturedAtProvider(orderId, paymentId) {
  try {
    const payments = await razorpay.fetchOrderPayments(orderId);
    const p = payments.find((x) => x.id === paymentId);
    if (p?.status === 'authorized') {
      const donation = await donationModel.findByOrderId(orderId);
      if (donation) await razorpay.capturePayment(paymentId, Number(donation.amount));
    }
  } catch (e) {
    logger.warn(`Provider capture check for ${paymentId} deferred to sync: ${e.message}`);
  }
}

/**
 * Payment status sync — the webhook-free safety net. For donations still 'created' after a couple of
 * minutes (e.g. the donor closed the tab before the checkout callback reached us), ask Razorpay what
 * actually happened and apply it through the same exactly-once capture path. Runs every few minutes
 * in-process and from `npm run maintenance`; also available to admins on demand.
 */
export async function syncPendingPayments({ minAgeSeconds = 120, limit = 50 } = {}) {
  if (!razorpay.isConfigured()) return { checked: 0, captured: 0, failed: 0, pending: 0, errors: 0 };
  const rows = await donationModel.listAwaitingSync({ minAgeSeconds, limit });
  const out = { checked: rows.length, captured: 0, failed: 0, pending: 0, errors: 0 };
  for (const d of rows) {
    try {
      const payments = await razorpay.fetchOrderPayments(d.provider_order_id);
      const amount = Number(d.amount);
      let paid = payments.find((p) => p.status === 'captured' && p.amount === amount && p.currency === 'INR');
      const authorized = payments.find((p) => p.status === 'authorized' && p.amount === amount && p.currency === 'INR');
      if (!paid && authorized) paid = await razorpay.capturePayment(authorized.id, amount);
      if (paid) {
        const result = await donationModel.capture({ orderId: d.provider_order_id, paymentId: paid.id, signature: null, expectedAmountPaise: paid.amount });
        if (!result.alreadyCaptured && result.donation && !result.amountMismatch && !result.notFound) {
          await recordProof(result.donation);
          await audit.record('payment.synced', { entityType: 'donation', entityId: d.id, metadata: { paymentId: paid.id, orderId: d.provider_order_id } });
          out.captured += 1;
        }
      } else if (payments.length > 0 && payments.every((p) => p.status === 'failed')
                 && Date.now() - new Date(d.created_at).getTime() > 30 * 60 * 1000) {
        await donationModel.markFailed(d.provider_order_id);
        out.failed += 1;
      } else {
        out.pending += 1;
      }
    } catch (e) {
      out.errors += 1;
      logger.warn(`Payment sync for order ${d.provider_order_id} failed: ${e.message}`);
    }
  }
  if (out.checked) logger.info(`Payment sync: ${JSON.stringify(out)}`);
  return out;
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
      await audit.record('payment.amount_mismatch', { entityType: 'donation', entityId: result.donation.id, metadata: { paymentId: payment.id, amount: payment.amount } });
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
 * Public integrity check for a donation. Recomputes its commitment from the CURRENT DB row and
 * compares with (a) the hash recorded at capture and (b) when anchored, a live read of the Fabric
 * ledger. `verified_on_chain` is true ONLY if all three agree.
 */
export async function getProof(donationId) {
  const donation = await donationModel.findById(donationId);
  if (!donation || donation.status !== 'captured') throw ApiError.notFound('Captured donation not found');
  const record = await chainRecord.getForDonation(donationId);
  if (!record) throw ApiError.notFound('No proof recorded for this donation');
  const { hash, payload } = donationCommitment(donation);

  let onchain = { checked: false, hash: null, message: 'Not anchored on the blockchain yet.' };
  if (record.commit_status === 'committed') {
    if (!fabric.isEnabled()) {
      onchain.message = 'Blockchain verification is currently unavailable.';
    } else {
      try {
        const rec = await fabric.readDonationProof(donationId);
        onchain = { checked: true, hash: rec.payloadHash, message: 'Read live from the Fabric ledger.' };
      } catch (e) {
        onchain.message = `Could not reach the blockchain: ${e.message}`;
      }
    }
  }
  return {
    donation_id: donation.id,
    payload,
    recorded_hash: record.payload_sha256,
    recomputed_hash: hash,
    matches_record: hash === record.payload_sha256,
    onchain_hash: onchain.hash,
    verified_on_chain: onchain.checked && onchain.hash === hash && hash === record.payload_sha256,
    message: onchain.message,
    chain: {
      status: record.commit_status,
      tx_id: record.fabric_tx_id,
      signed_by_org: record.fabric_msp_id ?? null,
      block_number: record.block_number != null ? Number(record.block_number) : null,
      committed_at: record.committed_at,
    },
  };
}
