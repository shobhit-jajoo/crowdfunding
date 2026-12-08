// Donation data access. Capture is transactional + idempotent so a payment is never double-counted,
// whether it arrives via the checkout callback or the webhook. All queries parameterized.
import { query, withTransaction } from '../db/pool.js';

export async function insertCreated({ campaignId, donorId, amountPaise, orderId, isAnonymous, message, riskFlags = [] }) {
  const { rows } = await query(
    `INSERT INTO donations (campaign_id, donor_id, amount, status, provider, provider_order_id, is_anonymous, message, risk_flags)
     VALUES ($1,$2,$3,'created','razorpay',$4,$5,$6,$7) RETURNING *`,
    [campaignId, donorId || null, amountPaise, orderId, Boolean(isAnonymous), message || null, riskFlags],
  );
  return rows[0];
}

export async function findById(id) {
  const { rows } = await query('SELECT * FROM donations WHERE id = $1', [id]);
  return rows[0] || null;
}

export async function findByOrderId(orderId) {
  const { rows } = await query('SELECT * FROM donations WHERE provider_order_id = $1', [orderId]);
  return rows[0] || null;
}

/**
 * Mark a donation captured and add its amount to the campaign total — exactly once.
 * Locks the row; if it is already captured, returns { alreadyCaptured: true } and changes nothing.
 * If expectedAmountPaise is given (webhook path) and differs from the order amount, nothing changes.
 */
export async function capture({ orderId, paymentId, signature, expectedAmountPaise }) {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM donations WHERE provider_order_id = $1 FOR UPDATE',
      [orderId],
    );
    const donation = rows[0];
    if (!donation) return { notFound: true };
    if (donation.status === 'captured') return { alreadyCaptured: true, donation };
    if (expectedAmountPaise !== undefined && Number(donation.amount) !== Number(expectedAmountPaise)) {
      return { amountMismatch: true, donation };
    }

    const upd = await client.query(
      `UPDATE donations
       SET status='captured', provider_payment_id=$2, provider_signature=$3, captured_at=now()
       WHERE id=$1 RETURNING *`,
      [donation.id, paymentId, signature || null],
    );
    await client.query('UPDATE campaigns SET raised_amount = raised_amount + $2 WHERE id = $1', [
      donation.campaign_id,
      donation.amount,
    ]);
    // Append-only, hash-chained ledger row in the SAME transaction: the money total and its
    // immutable record can never diverge (UNIQUE(donation_id, entry_type) blocks a second capture).
    await client.query(
      `INSERT INTO ledger_entries (entry_type, campaign_id, donation_id, amount, currency, provider_ref)
       VALUES ('donation_captured', $1, $2, $3, $4, $5)`,
      [donation.campaign_id, donation.id, donation.amount, donation.currency, paymentId],
    );
    return { alreadyCaptured: false, donation: upd.rows[0] };
  });
}

export async function markFailed(orderId) {
  await query(`UPDATE donations SET status='failed' WHERE provider_order_id=$1 AND status='created'`, [orderId]);
}

export async function listCapturedByCampaign(campaignId, limit = 20) {
  const { rows } = await query(
    `SELECT d.id, d.amount, d.is_anonymous, d.message, d.captured_at,
            CASE WHEN d.is_anonymous THEN NULL ELSE u.full_name END AS donor_name
     FROM donations d LEFT JOIN users u ON u.id = d.donor_id
     WHERE d.campaign_id = $1 AND d.status = 'captured'
     ORDER BY d.captured_at DESC LIMIT $2`,
    [campaignId, limit],
  );
  return rows;
}

export async function listByDonor(donorId, limit = 50) {
  const { rows } = await query(
    `SELECT d.id, d.campaign_id, d.amount, d.currency, d.status, d.is_anonymous, d.message,
            d.created_at, d.captured_at, c.title AS campaign_title
     FROM donations d JOIN campaigns c ON c.id = d.campaign_id
     WHERE d.donor_id = $1 AND d.status IN ('captured', 'refunded')
     ORDER BY d.captured_at DESC NULLS LAST LIMIT $2`,
    [donorId, limit],
  );
  return rows;
}

/** Velocity: how many donation attempts this donor started in the last hour. */
export async function countRecentByDonor(donorId) {
  const { rows } = await query(
    "SELECT count(*)::int AS n FROM donations WHERE donor_id = $1 AND created_at > now() - interval '1 hour'",
    [donorId],
  );
  return rows[0].n;
}

export async function listFlagged(limit = 100) {
  const { rows } = await query(
    `SELECT d.id, d.campaign_id, c.title AS campaign_title, d.donor_id, d.amount, d.status, d.risk_flags, d.created_at
     FROM donations d JOIN campaigns c ON c.id = d.campaign_id
     WHERE cardinality(d.risk_flags) > 0 ORDER BY d.created_at DESC LIMIT $1`,
    [limit],
  );
  return rows;
}

/** Donations still awaiting payment confirmation, old enough that the browser callback should have arrived. */
export async function listAwaitingSync({ minAgeSeconds = 120, maxAgeHours = 24, limit = 50 } = {}) {
  const { rows } = await query(
    `SELECT * FROM donations
     WHERE status = 'created' AND provider = 'razorpay' AND provider_order_id IS NOT NULL
       AND created_at < now() - make_interval(secs => $1)
       AND created_at > now() - make_interval(hours => $2)
     ORDER BY created_at ASC LIMIT $3`,
    [minAgeSeconds, maxAgeHours, limit],
  );
  return rows;
}
