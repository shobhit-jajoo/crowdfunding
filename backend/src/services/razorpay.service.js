// Razorpay integration. Payment/webhook signatures are verified with HMAC-SHA256 (constant-time
// compare). Order creation calls the Razorpay REST API (no SDK dependency). Secrets come from config.
import crypto from 'node:crypto';
import { config } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';

const ORDER_TIMEOUT_MS = 10_000;

// Placeholder keys (e.g. "rzp_test_PLACEHOLDER_REPLACE_ME") count as NOT configured, so the API says
// "payments not configured" honestly instead of failing at the provider with a confusing error.
const isPlaceholder = (v) => !v || /PLACEHOLDER|REPLACE_ME|CHANGE_ME/i.test(v);

export function isConfigured() {
  return !isPlaceholder(config.razorpay.keyId) && !isPlaceholder(config.razorpay.keySecret);
}

function hmacHex(secret, data) {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !/^[0-9a-f]+$/i.test(b)) return false;
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/** Create an order on Razorpay. amountPaise is an integer. Returns the order object. */
export async function createOrder({ amountPaise, receipt, notes }) {
  if (!isConfigured()) throw new ApiError(503, 'Payments are not configured yet');
  const auth = Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString('base64');
  let res;
  try {
    res = await fetch(`${config.razorpay.apiBase}/v1/orders`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt, notes }),
      signal: AbortSignal.timeout(ORDER_TIMEOUT_MS),
    });
  } catch (err) {
    logger.error(`Razorpay order request failed: ${err.message}`);
    throw new ApiError(502, 'Payment provider is unreachable, please try again');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.id) {
    // Provider error details are logged, not echoed to the client.
    logger.error(`Razorpay order creation failed (${res.status}): ${data?.error?.description || 'no detail'}`);
    throw new ApiError(502, 'Payment provider rejected the order, please try again');
  }
  if (data.amount !== amountPaise || data.currency !== 'INR') {
    throw new ApiError(502, 'Payment provider returned an inconsistent order');
  }
  return data;
}

/** Verify the checkout callback signature: HMAC(order_id|payment_id, key_secret) === signature. */
export function verifyPaymentSignature({ orderId, paymentId, signature }) {
  if (!config.razorpay.keySecret) return false;
  const expected = hmacHex(config.razorpay.keySecret, `${orderId}|${paymentId}`);
  return safeEqualHex(expected, signature);
}

/** Verify a webhook: HMAC(rawBody, webhook_secret) === X-Razorpay-Signature. rawBody must be the exact bytes. */
export function verifyWebhookSignature(rawBody, signature) {
  if (!config.razorpay.webhookSecret || !signature || !rawBody) return false;
  const expected = hmacHex(config.razorpay.webhookSecret, rawBody);
  return safeEqualHex(expected, signature);
}

// ---------------------------------------------------------------- server-side status sync (no webhook needed)

async function rzpGet(path) {
  const auth = Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString('base64');
  const res = await fetch(`${config.razorpay.apiBase}${path}`, {
    headers: { Authorization: `Basic ${auth}` },
    signal: AbortSignal.timeout(ORDER_TIMEOUT_MS),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Razorpay GET ${path.split('?')[0]} failed (${res.status})`);
  return data;
}

/** Payments attempted against an order, straight from Razorpay (the authoritative source). */
export async function fetchOrderPayments(orderId) {
  if (!/^order_[A-Za-z0-9]+$/.test(orderId)) throw new Error('Invalid order id');
  const data = await rzpGet(`/v1/orders/${orderId}/payments`);
  return Array.isArray(data.items) ? data.items : [];
}

/** Capture an authorized payment (for accounts without automatic capture). */
export async function capturePayment(paymentId, amountPaise) {
  if (!/^pay_[A-Za-z0-9]+$/.test(paymentId)) throw new Error('Invalid payment id');
  const auth = Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString('base64');
  const res = await fetch(`${config.razorpay.apiBase}/v1/payments/${paymentId}/capture`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount: amountPaise, currency: 'INR' }),
    signal: AbortSignal.timeout(ORDER_TIMEOUT_MS),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Razorpay capture failed (${res.status}): ${data?.error?.description || ''}`);
  return data;
}

/**
 * Refund a captured payment in full to the donor's original payment method. The idempotency key
 * (the donation id) makes a retried call return the same refund instead of refunding twice.
 */
export async function refundPayment(paymentId, amountPaise, { idempotencyKey, notes } = {}) {
  if (!isConfigured()) throw new ApiError(503, 'Payments are not configured yet');
  if (!/^pay_[A-Za-z0-9]+$/.test(paymentId)) throw new Error('Invalid payment id');
  const auth = Buffer.from(`${config.razorpay.keyId}:${config.razorpay.keySecret}`).toString('base64');
  let res;
  try {
    res = await fetch(`${config.razorpay.apiBase}/v1/payments/${paymentId}/refund`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json', 'X-Refund-Idempotency': idempotencyKey },
      body: JSON.stringify({ amount: amountPaise, speed: 'normal', notes }),
      signal: AbortSignal.timeout(ORDER_TIMEOUT_MS),
    });
  } catch (err) {
    logger.error(`Razorpay refund request failed: ${err.message}`);
    throw new ApiError(502, 'Payment provider is unreachable, please try again');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !/^rfnd_[A-Za-z0-9]+$/.test(data?.id || '')) {
    logger.error(`Razorpay refund failed (${res.status}): ${data?.error?.description || 'no detail'}`);
    throw new ApiError(502, 'Payment provider rejected the refund');
  }
  if (data.amount !== amountPaise || data.payment_id !== paymentId) throw new ApiError(502, 'Payment provider returned an inconsistent refund');
  return data;
}
