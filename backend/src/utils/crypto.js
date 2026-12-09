// Cryptographic helpers for integrity commitments.
import crypto from 'node:crypto';

export const sha256Hex = (data) => crypto.createHash('sha256').update(data).digest('hex');

// Opaque, URL-safe random token (for refresh tokens). 32 bytes = 256 bits of entropy.
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');

// Deterministic JSON (sorted keys at every level) so the same logical payload always hashes the same.
export function canonicalize(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(',')}}`;
}

// Cryptographic proof for a captured donation (hash of its canonical, non-sensitive facts).
export function donationCommitment(row) {
  const payload = {
    donationId: row.id,
    campaignId: row.campaign_id,
    amountPaise: Number(row.amount),
    currency: row.currency,
    providerPaymentId: row.provider_payment_id,
    capturedAt: row.captured_at ? new Date(row.captured_at).toISOString() : null,
  };
  const canonical = canonicalize(payload);
  return { payload, canonical, hash: sha256Hex(canonical) };
}

/**
 * Build the cryptographic commitment for a campaign from its (raw, paise) DB row.
 * Uses fields that are immutable once the campaign is approved, so the hash is stable and any
 * later tampering with these columns makes verification fail.
 */
export function campaignCommitment(row) {
  const payload = {
    campaignId: row.id,
    title: row.title,
    category: row.category,
    goalAmountPaise: Number(row.goal_amount),
    creatorId: row.creator_id,
    deadline: row.deadline ? new Date(row.deadline).toISOString().slice(0, 10) : null,
  };
  const canonical = canonicalize(payload);
  return { payload, canonical, hash: sha256Hex(canonical) };
}

// ---------------- Phase 7 commitments (canonical JSON -> SHA-256) ----------------
const iso = (d) => (d ? new Date(d).toISOString() : null);

/** Milestone submission n: what the creator claimed + the exact evidence files (by SHA-256). */
export function milestoneSubmissionCommitment(m, evidenceHashes) {
  const payload = {
    milestoneId: m.id,
    campaignId: m.campaign_id,
    seq: Number(m.seq),
    title: m.title,
    targetAmountPaise: Number(m.target_amount),
    submission: Number(m.submission_count),
    evidenceNote: m.evidence_note || '',
    evidence: [...evidenceHashes].sort(),
    submittedAt: iso(m.submitted_at),
  };
  const canonical = canonicalize(payload);
  return { payload, canonical, hash: sha256Hex(canonical) };
}

/** Reviewer decision on submission n, chained to the submission's own hash. */
export function milestoneDecisionCommitment(m, { decision, reviewerId, comment, submissionHash }) {
  const payload = {
    milestoneId: m.id,
    campaignId: m.campaign_id,
    submission: Number(m.submission_count),
    submissionHash,
    decision,
    reviewerId,
    comment: comment || '',
    decidedAt: iso(m.decided_at),
  };
  const canonical = canonicalize(payload);
  return { payload, canonical, hash: sha256Hex(canonical) };
}

/** Fund release confirmed by two administrators. The payout reference is committed by hash only. */
export function fundTransferCommitment(r) {
  const payload = {
    releaseId: r.id,
    campaignId: r.campaign_id,
    milestoneId: r.milestone_id,
    amountPaise: Number(r.amount),
    method: r.method,
    referenceSha256: sha256Hex(`fundtrace-payout-ref:${r.reference}`),
    requestedBy: r.requested_by,
    confirmedBy: r.confirmed_by,
    confirmedAt: iso(r.confirmed_at),
  };
  const canonical = canonicalize(payload);
  return { payload, canonical, hash: sha256Hex(canonical) };
}

/** Campaign completion: totals and the released milestones at the moment it closed. */
export function campaignCompletionCommitment(c, { releasedPaise, milestoneIds, completedAt }) {
  const payload = {
    campaignId: c.id,
    raisedPaise: Number(c.raised_amount),
    releasedPaise: Number(releasedPaise),
    milestones: [...milestoneIds].sort(),
    completedAt: iso(completedAt),
  };
  const canonical = canonicalize(payload);
  return { payload, canonical, hash: sha256Hex(canonical) };
}
