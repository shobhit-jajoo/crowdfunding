// Refunds (Phase 8): an administrator (with a fresh re-authentication) returns a captured donation in
// full to the donor's ORIGINAL payment method via Razorpay. The money cannot be redirected anywhere
// else, so one administrator suffices (fund releases, which pay a third party, need two).
//
// One transaction, holding row locks on the donation and its campaign for the provider call (≤10 s):
//   checks -> Razorpay refund (idempotency key = donation id) -> donation 'refunded'
//   -> campaign total reduced -> negative 'donation_refunded' ledger entry (hash-chained).
// If the database step fails after Razorpay refunded, retrying is safe: the idempotency key returns the
// same refund and the unique refund id prevents double booking.
// A refund is refused when it would leave the campaign with less money than was already paid out.
import { withTransaction } from '../db/pool.js';
import { ApiError } from '../utils/ApiError.js';
import * as razorpay from './razorpay.service.js';
import * as audit from './audit.service.js';

const rupees = (paise) => Math.round(Number(paise) / 100);

export async function refund(donationId, admin, { reason }, ctx = {}) {
  const result = await withTransaction(async (client) => {
    const { rows: [d] } = await client.query('SELECT * FROM donations WHERE id=$1 FOR UPDATE', [donationId]);
    if (!d) throw ApiError.notFound('Donation not found');
    if (d.status === 'refunded') throw ApiError.conflict('This donation is already refunded');
    if (d.status !== 'captured' || !d.provider_payment_id) throw ApiError.conflict(`Only captured donations can be refunded (this one is ${d.status})`);
    const { rows: [c] } = await client.query('SELECT id, raised_amount FROM campaigns WHERE id=$1 FOR UPDATE', [d.campaign_id]);
    const { rows: [r] } = await client.query(
      "SELECT coalesce(sum(amount),0)::bigint AS t FROM fund_releases WHERE campaign_id=$1 AND status IN ('requested','confirmed')",
      [d.campaign_id],
    );
    const committed = Number(r.t);
    if (Number(c.raised_amount) - Number(d.amount) < committed) {
      throw ApiError.conflict(`Refusing: ₹${rupees(committed)} of this campaign's funds are already paid out or awaiting payout confirmation`);
    }
    const rf = await razorpay.refundPayment(d.provider_payment_id, Number(d.amount), {
      idempotencyKey: d.id, notes: { donation_id: d.id },
    });
    const { rows: [done] } = await client.query(
      `UPDATE donations SET status='refunded', refund_provider_id=$2, refund_reason=$3, refunded_by=$4, refunded_at=now()
       WHERE id=$1 RETURNING *`,
      [d.id, rf.id, reason, admin.id],
    );
    await client.query('UPDATE campaigns SET raised_amount = raised_amount - $2 WHERE id=$1', [d.campaign_id, d.amount]);
    await client.query(
      `INSERT INTO ledger_entries (entry_type, campaign_id, donation_id, amount, currency, provider_ref)
       VALUES ('donation_refunded', $1, $2, $3, 'INR', $4)`,
      [d.campaign_id, d.id, -Number(d.amount), rf.id],
    );
    return { donation: done, providerStatus: rf.status };
  });
  await audit.record('donation.refunded', {
    actorId: admin.id, entityType: 'donation', entityId: donationId,
    metadata: { campaignId: result.donation.campaign_id, amountPaise: Number(result.donation.amount), refundId: result.donation.refund_provider_id, reason },
    ip: ctx.ip,
  });
  return {
    id: result.donation.id,
    status: result.donation.status,
    amount: rupees(result.donation.amount),
    refund_id: result.donation.refund_provider_id,
    provider_status: result.providerStatus, // 'processed' or 'pending' (Razorpay completes it)
    refunded_at: result.donation.refunded_at,
  };
}
