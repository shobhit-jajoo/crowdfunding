// Signed donation receipts. A receipt is a small JSON document signed with the platform's Ed25519 key:
// verifiable offline with the public key from GET /api/keys, and online via POST /api/verify/receipt
// (which also checks it still matches the donation record). No donor name/email/contact is included.
import { query } from '../db/pool.js';
import { ApiError } from '../utils/ApiError.js';
import { signPayload, verifyPayload } from '../utils/signing.js';

async function loadCaptured(donationId) {
  const { rows } = await query(
    `SELECT d.*, c.title AS campaign_title,
            (SELECT payload_sha256 FROM blockchain_records b WHERE b.donation_id = d.id AND b.record_type = 'donation_proof'
             ORDER BY created_at DESC LIMIT 1) AS proof_sha256
     FROM donations d JOIN campaigns c ON c.id = d.campaign_id WHERE d.id = $1`,
    [donationId],
  );
  return rows[0] || null;
}

function receiptBody(d) {
  const paise = Number(d.amount);
  return {
    type: 'fundtrace.donation_receipt',
    version: 1,
    receipt_no: `FT-${d.id.slice(0, 8).toUpperCase()}`,
    donation_id: d.id,
    campaign: { id: d.campaign_id, title: d.campaign_title },
    amount_paise: paise,
    amount: `${Math.floor(paise / 100)}.${String(paise % 100).padStart(2, '0')}`,
    currency: d.currency,
    payment_reference: d.provider_payment_id,
    captured_at: new Date(d.captured_at).toISOString(),
    proof_sha256: d.proof_sha256,
    issuer: 'FundTrace',
    issued_at: new Date().toISOString(),
  };
}

/** Build + sign a receipt. `user` must be the donor or staff (callers pass `trusted` right after capture). */
export async function issueReceipt(donationId, user, { trusted = false } = {}) {
  const d = await loadCaptured(donationId);
  const allowed = trusted || (user && (user.id === d?.donor_id || ['administrator', 'auditor'].includes(user.role)));
  if (!d || d.status !== 'captured' || !allowed) throw ApiError.notFound('Receipt not found');
  const receipt = receiptBody(d);
  return { receipt, signature: signPayload(receipt) };
}

/**
 * Verify a receipt: (1) the Ed25519 signature over its canonical JSON, and (2) that it still matches
 * the donation record (status captured, same amount, payment reference, capture time and proof hash).
 */
export async function verifyReceipt({ receipt, signature }) {
  const signatureValid = verifyPayload(receipt, signature || {});
  let recordMatches = false;
  let status = null;
  if (signatureValid && receipt?.donation_id) {
    const d = await loadCaptured(String(receipt.donation_id)).catch(() => null);
    status = d?.status ?? 'not_found';
    recordMatches = Boolean(
      d && d.status === 'captured'
      && Number(d.amount) === receipt.amount_paise
      && d.provider_payment_id === receipt.payment_reference
      && new Date(d.captured_at).toISOString() === receipt.captured_at
      && d.proof_sha256 === receipt.proof_sha256,
    );
  }
  return {
    signature_valid: signatureValid,
    record_matches: recordMatches,
    donation_status: status,
    valid: signatureValid && recordMatches,
    message: !signatureValid
      ? 'Invalid signature: this receipt was not issued by FundTrace or has been altered.'
      : recordMatches
        ? 'Genuine: signed by FundTrace and matches the donation record.'
        : 'The signature is genuine, but the donation record no longer matches this receipt (e.g. refunded).',
  };
}
