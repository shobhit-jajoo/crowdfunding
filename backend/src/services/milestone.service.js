// Milestones (Phase 7) — reviewers-only approval model (owner's decision, 2026-12-09).
//
//   planning   creator adds/edits/removes milestones while the campaign is draft/rejected;
//              targets may not exceed the goal, and must add up to it when the campaign is submitted.
//   submit     campaign live; milestones go in order (every earlier one approved/released); ≥1 evidence
//              file. Submission n is committed on Fabric by the Platform org (exact evidence hashes).
//   review     an administrator approves or rejects. The decision — chained to the submission hash — is
//              committed by the Campaign Verification org. A rejected milestone can be resubmitted.
//   release    see release.service.js (two different administrators).
//
// The ledger enforces the same order across organizations: no decision without a registered
// submission, no transfer without an approval (chaincode RecordMilestoneDecision / RecordFundTransfer).
import { query, withTransaction } from '../db/pool.js';
import { ApiError } from '../utils/ApiError.js';
import { config } from '../config/env.js';
import { milestoneSubmissionCommitment, milestoneDecisionCommitment } from '../utils/crypto.js';
import * as campaignModel from '../models/campaign.model.js';
import * as docs from './document.service.js';
import * as audit from './audit.service.js';
import { anchorRecord } from './chainSync.service.js';

const MAX_MILESTONES = 10;
const PUBLIC = ['active', 'approved', 'completed'];
const STAFF = ['administrator', 'auditor'];
const PLANNING = ['draft', 'rejected'];

const rupees = (paise) => Math.round(Number(paise) / 100);

async function loadCampaign(id) {
  const c = await campaignModel.getById(id);
  if (!c) throw ApiError.notFound('Campaign not found');
  return c;
}

async function loadMilestone(campaignId, milestoneId) {
  const { rows } = await query('SELECT * FROM milestones WHERE id=$1 AND campaign_id=$2', [milestoneId, campaignId]);
  if (!rows[0]) throw ApiError.notFound('Milestone not found');
  return rows[0];
}

function chainView(r) {
  if (!r) return null;
  return {
    record_type: r.record_type,
    status: r.commit_status,
    payload_sha256: r.payload_sha256,
    tx_id: r.fabric_tx_id,
    block_number: r.block_number != null ? Number(r.block_number) : null,
    signed_by_org: r.fabric_msp_id,
  };
}

function view(m, { chain = [], evidence = [], release = null, privileged = false }) {
  const latest = (type) => chain.filter((c) => c.record_type === type).at(-1) || null;
  const decision = chain.filter((c) => ['milestone_approved', 'milestone_rejected'].includes(c.record_type)).at(-1) || null;
  return {
    id: m.id,
    seq: Number(m.seq),
    title: m.title,
    description: m.description,
    target_amount: rupees(m.target_amount),
    status: m.status,
    submission_count: Number(m.submission_count),
    evidence_note: m.evidence_note,
    submitted_at: m.submitted_at,
    decided_at: m.decided_at,
    review_comment: m.review_comment,
    evidence,
    chain: {
      submission: chainView(latest('milestone_submitted')),
      decision: chainView(decision),
      transfer: chainView(latest('fund_transfer_ref')),
    },
    release: release && {
      id: release.id,
      amount: rupees(release.amount),
      method: release.method,
      status: release.status,
      requested_at: release.requested_at,
      confirmed_at: release.confirmed_at,
      // the payout reference and who acted are for staff only
      ...(privileged ? { reference: release.reference, requested_by: release.requested_by, confirmed_by: release.confirmed_by } : {}),
    },
  };
}

export async function list(campaignId, requester) {
  const c = await loadCampaign(campaignId);
  const isOwner = requester?.id === c.creator_id;
  const isStaff = requester && STAFF.includes(requester.role);
  if (!PUBLIC.includes(c.status) && !isOwner && !isStaff) throw ApiError.notFound('Campaign not found');
  const { rows: ms } = await query('SELECT * FROM milestones WHERE campaign_id=$1 ORDER BY seq', [campaignId]);
  const { rows: chain } = await query(
    `SELECT * FROM blockchain_records WHERE milestone_id IN (SELECT id FROM milestones WHERE campaign_id=$1)
     ORDER BY created_at`,
    [campaignId],
  );
  const { rows: releases } = await query(
    "SELECT * FROM fund_releases WHERE campaign_id=$1 AND status <> 'cancelled'", [campaignId],
  );
  const out = [];
  for (const m of ms) {
    out.push(view(m, {
      chain: chain.filter((r) => r.milestone_id === m.id),
      evidence: await docs.listForMilestone(m.id, { includePrivate: isOwner || isStaff }),
      release: releases.find((r) => r.milestone_id === m.id) || null,
      privileged: isStaff,
    }));
  }
  const goal = Number(c.goal_amount);
  const planned = ms.reduce((s, m) => s + Number(m.target_amount), 0);
  return { milestones: out, goal_amount: rupees(goal), planned_amount: rupees(planned), fully_planned: planned === goal };
}

// ---------------------------------------------------------------- planning (creator, draft/rejected)

function requirePlanner(c, user) {
  if (c.creator_id !== user.id) throw ApiError.forbidden('Only the campaign creator can plan milestones');
  if (!PLANNING.includes(c.status)) throw ApiError.conflict('Milestones can only be changed while the campaign is a draft or rejected');
}

async function plannedTotal(client, campaignId, excludeId = null) {
  const { rows } = await client.query(
    'SELECT coalesce(sum(target_amount),0)::bigint AS t, count(*)::int AS n FROM milestones WHERE campaign_id=$1 AND ($2::uuid IS NULL OR id <> $2)',
    [campaignId, excludeId],
  );
  return { total: Number(rows[0].t), count: rows[0].n };
}

export async function create(campaignId, user, { title, description, target_amount }) {
  const c = await loadCampaign(campaignId);
  requirePlanner(c, user);
  const target = Math.round(target_amount * 100);
  const m = await withTransaction(async (client) => {
    await client.query('SELECT id FROM campaigns WHERE id=$1 FOR UPDATE', [campaignId]); // serialise per campaign
    const { total, count } = await plannedTotal(client, campaignId);
    if (count >= MAX_MILESTONES) throw ApiError.conflict(`A campaign can have at most ${MAX_MILESTONES} milestones`);
    if (total + target > Number(c.goal_amount)) {
      throw ApiError.badRequest(`Milestone targets would exceed the campaign goal (₹${rupees(c.goal_amount)}); ₹${rupees(Number(c.goal_amount) - total)} left to plan`);
    }
    const { rows } = await client.query(
      `INSERT INTO milestones (campaign_id, seq, title, description, target_amount)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [campaignId, count + 1, title, description || null, target],
    );
    return rows[0];
  });
  return view(m, {});
}

export async function update(campaignId, milestoneId, user, { title, description, target_amount }) {
  const c = await loadCampaign(campaignId);
  requirePlanner(c, user);
  const m = await loadMilestone(campaignId, milestoneId);
  const target = target_amount !== undefined ? Math.round(target_amount * 100) : Number(m.target_amount);
  const updated = await withTransaction(async (client) => {
    await client.query('SELECT id FROM campaigns WHERE id=$1 FOR UPDATE', [campaignId]);
    const { total } = await plannedTotal(client, campaignId, milestoneId);
    if (total + target > Number(c.goal_amount)) throw ApiError.badRequest('Milestone targets would exceed the campaign goal');
    const { rows } = await client.query(
      'UPDATE milestones SET title=$2, description=$3, target_amount=$4 WHERE id=$1 RETURNING *',
      [milestoneId, title ?? m.title, description !== undefined ? description : m.description, target],
    );
    return rows[0];
  });
  return view(updated, {});
}

export async function remove(campaignId, milestoneId, user) {
  const c = await loadCampaign(campaignId);
  requirePlanner(c, user);
  await loadMilestone(campaignId, milestoneId);
  await withTransaction(async (client) => {
    await client.query('SELECT id FROM campaigns WHERE id=$1 FOR UPDATE', [campaignId]);
    await client.query('DELETE FROM milestones WHERE id=$1', [milestoneId]);
    // close the gap in the ordering (two-step to dodge the (campaign_id, seq) unique constraint)
    await client.query('UPDATE milestones SET seq = seq + 1000 WHERE campaign_id=$1', [campaignId]);
    await client.query(
      `UPDATE milestones m SET seq = r.rn FROM (
         SELECT id, row_number() OVER (ORDER BY seq) AS rn FROM milestones WHERE campaign_id=$1) r
       WHERE m.id = r.id`,
      [campaignId],
    );
  });
}

/** Called before a campaign is submitted for approval: if milestones exist they must cover the goal exactly. */
export async function assertPlanComplete(campaign) {
  const { rows } = await query('SELECT coalesce(sum(target_amount),0)::bigint AS t, count(*)::int AS n FROM milestones WHERE campaign_id=$1', [campaign.id]);
  if (rows[0].n > 0 && Number(rows[0].t) !== Number(campaign.goal_amount)) {
    throw ApiError.badRequest(`Milestone targets add up to ₹${rupees(rows[0].t)} but the goal is ₹${rupees(campaign.goal_amount)}; they must match before submitting`);
  }
}

// ---------------------------------------------------------------- submission (creator, campaign live)

async function insertChainRecord(client, { recordType, campaignId, milestoneId, releaseId = null, hash, fn, args }) {
  const { rows } = await client.query(
    `INSERT INTO blockchain_records (record_type, campaign_id, milestone_id, release_id, payload_sha256,
                                     fabric_channel, fabric_chaincode, commit_status, anchor_args, created_at)
     VALUES ($1::chain_record_type, $2, $3, $4, $5, $6, $7, 'pending', $8, clock_timestamp()) RETURNING *`,
    // clock_timestamp(), not now(): records written in one transaction keep their real order (ledger order)
    [recordType, campaignId, milestoneId, releaseId, hash, config.fabric.channel, config.fabric.chaincode, JSON.stringify({ fn, args })],
  );
  return rows[0];
}
export { insertChainRecord };

/**
 * Every campaign/milestone ledger record not yet committed, oldest first — anchored together so the ledger
 * sees them in the order they happened (an old rejection must land before a later approval, or the
 * chaincode would refuse it once the milestone is approved).
 */
export async function unanchoredFor(client, campaignId) {
  const { rows } = await client.query(
    `SELECT * FROM blockchain_records
     WHERE campaign_id=$1 AND commit_status <> 'committed'
       AND record_type IN ('campaign_registered','milestone_submitted','milestone_approved','milestone_rejected',
                           'fund_transfer_ref','campaign_completed')
     ORDER BY created_at, id`,
    [campaignId],
  );
  return rows;
}

/** Best-effort immediate anchoring; failures are retried by the chain-sync worker. */
export async function anchorNow(records) {
  const { isEnabled } = await import('../fabric/fabricService.js');
  if (!isEnabled()) return;
  for (const r of records) {
    const out = await anchorRecord(r);
    if (out?.commit_status !== 'committed') break; // later records depend on earlier ones (ledger order)
  }
}

export async function submit(campaignId, milestoneId, user, { note }, ctx = {}) {
  const c = await loadCampaign(campaignId);
  if (c.creator_id !== user.id) throw ApiError.forbidden('Only the campaign creator can submit milestones');
  if (c.status !== 'active') throw ApiError.conflict('Milestones can only be submitted while the campaign is live');

  const record = await withTransaction(async (client) => {
    const { rows: [m] } = await client.query('SELECT * FROM milestones WHERE id=$1 AND campaign_id=$2 FOR UPDATE', [milestoneId, campaignId]);
    if (!m) throw ApiError.notFound('Milestone not found');
    if (!['planned', 'rejected'].includes(m.status)) throw ApiError.conflict(`A milestone that is ${m.status} cannot be submitted`);
    const { rows: earlier } = await client.query(
      "SELECT seq, status FROM milestones WHERE campaign_id=$1 AND seq < $2 AND status NOT IN ('approved','released')",
      [campaignId, m.seq],
    );
    if (earlier.length) throw ApiError.conflict(`Milestone ${earlier[0].seq} must be approved before milestone ${m.seq} can be submitted`);
    const { rows: ev } = await client.query('SELECT sha256_hex FROM documents WHERE milestone_id=$1', [milestoneId]);
    if (!ev.length) throw ApiError.badRequest('Attach at least one evidence document before submitting');

    const { rows: [sub] } = await client.query(
      `UPDATE milestones SET status='submitted', submission_count = submission_count + 1, submitted_at = now(),
              evidence_note=$2, decided_at=NULL, reviewed_by=NULL, review_comment=NULL
       WHERE id=$1 RETURNING *`,
      [milestoneId, note],
    );
    const { hash } = milestoneSubmissionCommitment(sub, ev.map((e) => e.sha256_hex));
    const rec = await insertChainRecord(client, {
      recordType: 'milestone_submitted', campaignId, milestoneId, hash,
      fn: 'RegisterMilestoneSubmission',
      args: [milestoneId, campaignId, String(sub.submission_count), hash, JSON.stringify({ seq: Number(sub.seq), evidenceCount: ev.length })],
    });
    return { rec, queue: await unanchoredFor(client, campaignId) };
  });
  await audit.record('milestone.submitted', { actorId: user.id, entityType: 'milestone', entityId: milestoneId, metadata: { campaignId, hash: record.rec.payload_sha256 }, ip: ctx.ip });
  await anchorNow(record.queue);
  return (await list(campaignId, user)).milestones.find((m) => m.id === milestoneId);
}

// ---------------------------------------------------------------- review (administrator)

export async function review(campaignId, milestoneId, admin, { decision, comment }, ctx = {}) {
  const c = await loadCampaign(campaignId);
  if (c.status !== 'active') throw ApiError.conflict('Milestones can only be reviewed while the campaign is live');
  const pending = await withTransaction(async (client) => {
    const { rows: [m] } = await client.query('SELECT * FROM milestones WHERE id=$1 AND campaign_id=$2 FOR UPDATE', [milestoneId, campaignId]);
    if (!m) throw ApiError.notFound('Milestone not found');
    if (m.status !== 'submitted') throw ApiError.conflict(`Only submitted milestones can be reviewed (this one is ${m.status})`);
    const { rows: [subRec] } = await client.query(
      `SELECT * FROM blockchain_records WHERE milestone_id=$1 AND record_type='milestone_submitted'
       ORDER BY created_at DESC LIMIT 1`,
      [milestoneId],
    );
    const { rows: [decided] } = await client.query(
      `UPDATE milestones SET status=$2::milestone_status, decided_at=now(), reviewed_by=$3, review_comment=$4
       WHERE id=$1 RETURNING *`,
      [milestoneId, decision, admin.id, comment || null],
    );
    const { hash } = milestoneDecisionCommitment(decided, {
      decision, reviewerId: admin.id, comment, submissionHash: subRec.payload_sha256,
    });
    await insertChainRecord(client, {
      recordType: decision === 'approved' ? 'milestone_approved' : 'milestone_rejected',
      campaignId, milestoneId, hash,
      fn: 'RecordMilestoneDecision',
      args: [milestoneId, campaignId, String(decided.submission_count), decision, hash, JSON.stringify({ seq: Number(decided.seq) })],
    });
    return unanchoredFor(client, campaignId); // the submission (if still pending) goes first
  });
  await audit.record(`milestone.${decision}`, { actorId: admin.id, entityType: 'milestone', entityId: milestoneId, metadata: { campaignId }, ip: ctx.ip });
  await anchorNow(pending);
  return (await list(campaignId, admin)).milestones.find((m) => m.id === milestoneId);
}

/** Administrator queue: submitted milestones awaiting review, and requested releases awaiting a second admin. */
export async function reviewQueue() {
  const { rows } = await query(
    `SELECT m.id, m.campaign_id, m.seq, m.title, m.target_amount, m.submitted_at, m.submission_count, m.evidence_note,
            c.title AS campaign_title
     FROM milestones m JOIN campaigns c ON c.id = m.campaign_id
     WHERE m.status = 'submitted' AND c.status = 'active' ORDER BY m.submitted_at`,
  );
  return rows.map((r) => ({ ...r, seq: Number(r.seq), target_amount: rupees(r.target_amount) }));
}
