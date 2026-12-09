// Fund releases (Phase 7) — maker-checker, recorded not automated.
//
// FundTrace never moves money itself: the payout happens through ordinary banking / payout rails, and an
// administrator records its reference (e.g. a UTR). A DIFFERENT administrator must confirm it (enforced
// here AND by a database CHECK). Both steps require a fresh re-authentication (step-up, enforced by the routes).
//
// Limits, re-checked inside the confirming transaction under row locks:
//   - only an APPROVED milestone, at most one live release per milestone
//   - amount <= the milestone's target
//   - total confirmed releases for the campaign <= money actually captured (raised_amount)
// Confirmation, in ONE transaction: release confirmed -> milestone released -> negative ledger entry
// (hash-chained) -> chain record (Platform org; the chaincode itself refuses a transfer for a milestone
// Verification never approved) -> if every milestone is released, campaign completed + completion record.
import { query, withTransaction } from '../db/pool.js';
import { ApiError } from '../utils/ApiError.js';
import { fundTransferCommitment, campaignCompletionCommitment } from '../utils/crypto.js';
import * as audit from './audit.service.js';
import { insertChainRecord, anchorNow, unanchoredFor } from './milestone.service.js';

const rupees = (paise) => Math.round(Number(paise) / 100);

function view(r) {
  return {
    id: r.id,
    campaign_id: r.campaign_id,
    milestone_id: r.milestone_id,
    amount: rupees(r.amount),
    method: r.method,
    reference: r.reference,
    status: r.status,
    requested_by: r.requested_by,
    requested_at: r.requested_at,
    confirmed_by: r.confirmed_by,
    confirmed_at: r.confirmed_at,
  };
}

async function releasedPaise(client, campaignId) {
  const { rows } = await client.query(
    "SELECT coalesce(sum(amount),0)::bigint AS t FROM fund_releases WHERE campaign_id=$1 AND status='confirmed'", [campaignId],
  );
  return Number(rows[0].t);
}

export async function request(campaignId, milestoneId, admin, { amount, method, reference }, ctx = {}) {
  const amountPaise = Math.round(amount * 100);
  const row = await withTransaction(async (client) => {
    const { rows: [c] } = await client.query('SELECT * FROM campaigns WHERE id=$1 FOR UPDATE', [campaignId]);
    if (!c) throw ApiError.notFound('Campaign not found');
    const { rows: [m] } = await client.query('SELECT * FROM milestones WHERE id=$1 AND campaign_id=$2 FOR UPDATE', [milestoneId, campaignId]);
    if (!m) throw ApiError.notFound('Milestone not found');
    if (m.status !== 'approved') throw ApiError.conflict(`Funds can only be released for an approved milestone (this one is ${m.status})`);
    if (amountPaise > Number(m.target_amount)) throw ApiError.badRequest(`The release exceeds the milestone target (₹${rupees(m.target_amount)})`);
    const released = await releasedPaise(client, campaignId);
    if (released + amountPaise > Number(c.raised_amount)) {
      throw ApiError.badRequest(`Only ₹${rupees(Number(c.raised_amount) - released)} of donated funds remain unreleased`);
    }
    try {
      const { rows } = await client.query(
        `INSERT INTO fund_releases (campaign_id, milestone_id, amount, method, reference, requested_by)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [campaignId, milestoneId, amountPaise, method, reference, admin.id],
      );
      return rows[0];
    } catch (e) {
      if (e.code === '23505' && e.constraint === 'idx_release_reference_once') {
        throw ApiError.conflict('This payout reference is already recorded for another release; one transfer cannot back two payouts');
      }
      if (e.code === '23505') throw ApiError.conflict('This milestone already has a release awaiting confirmation or confirmed');
      throw e;
    }
  });
  await audit.record('release.requested', { actorId: admin.id, entityType: 'fund_release', entityId: row.id, metadata: { campaignId, milestoneId, amountPaise }, ip: ctx.ip });
  return view(row);
}

export async function confirm(releaseId, admin, ctx = {}) {
  let records = [];
  const row = await withTransaction(async (client) => {
    const { rows: [r] } = await client.query('SELECT * FROM fund_releases WHERE id=$1 FOR UPDATE', [releaseId]);
    if (!r) throw ApiError.notFound('Release not found');
    if (r.status !== 'requested') throw ApiError.conflict(`This release is already ${r.status}`);
    if (r.requested_by === admin.id) throw ApiError.forbidden('A different administrator must confirm this release (two-person rule)');
    const { rows: [c] } = await client.query('SELECT * FROM campaigns WHERE id=$1 FOR UPDATE', [r.campaign_id]);
    const { rows: [m] } = await client.query('SELECT * FROM milestones WHERE id=$1 FOR UPDATE', [r.milestone_id]);
    if (m.status !== 'approved') throw ApiError.conflict(`The milestone is ${m.status}, not approved`);
    const released = await releasedPaise(client, r.campaign_id);
    if (released + Number(r.amount) > Number(c.raised_amount)) throw ApiError.conflict('Confirming would release more than was donated');

    const { rows: [done] } = await client.query(
      "UPDATE fund_releases SET status='confirmed', confirmed_by=$2, confirmed_at=now() WHERE id=$1 RETURNING *",
      [releaseId, admin.id],
    );
    await client.query("UPDATE milestones SET status='released' WHERE id=$1", [r.milestone_id]);
    await client.query(
      `INSERT INTO ledger_entries (entry_type, campaign_id, release_id, amount, currency, provider_ref)
       VALUES ('funds_released', $1, $2, $3, 'INR', $4)`,
      [r.campaign_id, releaseId, -Number(r.amount), `${r.method}:${r.reference}`],
    );
    const { hash } = fundTransferCommitment(done);
    await insertChainRecord(client, {
      recordType: 'fund_transfer_ref', campaignId: r.campaign_id, milestoneId: r.milestone_id, releaseId, hash,
      fn: 'RecordFundTransfer',
      args: [releaseId, r.milestone_id, r.campaign_id, hash, JSON.stringify({ amountPaise: Number(r.amount), method: r.method })],
    });

    // Every milestone released -> the campaign is complete.
    const { rows: open } = await client.query("SELECT 1 FROM milestones WHERE campaign_id=$1 AND status <> 'released'", [r.campaign_id]);
    if (!open.length) {
      const { rows: [closed] } = await client.query(
        "UPDATE campaigns SET status='completed' WHERE id=$1 RETURNING *, now() AS completed_at", [r.campaign_id],
      );
      const { rows: ids } = await client.query('SELECT id FROM milestones WHERE campaign_id=$1', [r.campaign_id]);
      const { hash: ch } = campaignCompletionCommitment(closed, {
        releasedPaise: released + Number(r.amount), milestoneIds: ids.map((x) => x.id), completedAt: closed.completed_at,
      });
      await insertChainRecord(client, {
        recordType: 'campaign_completed', campaignId: r.campaign_id, milestoneId: null, hash: ch,
        fn: 'RecordCampaignCompletion',
        args: [r.campaign_id, ch, JSON.stringify({ releasedPaise: released + Number(r.amount), milestones: ids.length })],
      });
    }
    // the approval (and anything else still waiting) must reach the ledger before the transfer: the chaincode checks it
    records = await unanchoredFor(client, r.campaign_id);
    return done;
  });
  await audit.record('release.confirmed', {
    actorId: admin.id, entityType: 'fund_release', entityId: releaseId,
    metadata: { campaignId: row.campaign_id, milestoneId: row.milestone_id, amountPaise: Number(row.amount), requestedBy: row.requested_by },
    ip: ctx.ip,
  });
  await anchorNow(records);
  return view(row);
}

export async function cancel(releaseId, admin, ctx = {}) {
  const { rows } = await query(
    "UPDATE fund_releases SET status='cancelled', cancelled_by=$2, cancelled_at=now() WHERE id=$1 AND status='requested' RETURNING *",
    [releaseId, admin.id],
  );
  if (!rows[0]) throw ApiError.conflict('Only a release awaiting confirmation can be cancelled');
  await audit.record('release.cancelled', { actorId: admin.id, entityType: 'fund_release', entityId: releaseId, ip: ctx.ip });
  return view(rows[0]);
}

export async function pending() {
  const { rows } = await query(
    `SELECT r.*, c.title AS campaign_title, m.title AS milestone_title, m.seq
     FROM fund_releases r JOIN campaigns c ON c.id = r.campaign_id JOIN milestones m ON m.id = r.milestone_id
     WHERE r.status = 'requested' ORDER BY r.requested_at`,
  );
  return rows.map((r) => ({ ...view(r), campaign_title: r.campaign_title, milestone_title: r.milestone_title, seq: Number(r.seq) }));
}
