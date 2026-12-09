// Phase 6 — keeps PostgreSQL and the Fabric ledger in sync without anyone pressing "retry".
//
// Every fact we anchor first gets a blockchain_records row (pending). The request that created it tries
// to commit immediately; if Fabric is down the row is marked failed with a backoff (chainRecord.markFailed).
// This worker periodically re-submits due rows in creation order (so a milestone submission is always
// retried before the decision that depends on it), using the STORED hash — never a recomputed one.
import { query } from '../db/pool.js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import * as fabric from '../fabric/fabricService.js';
import * as chainRecord from '../models/chainRecord.model.js';
import { ORGS } from '../fabric/gateway.js';
import { retryAnchors as retryMerkle } from './merkle.service.js';

/** The chaincode call that anchors a record. New record types store it; older types are derived. */
export function anchorCall(rec) {
  if (rec.anchor_args?.fn) return rec.anchor_args;
  switch (rec.record_type) {
    case 'campaign_registered':
      return { fn: 'RegisterCampaign', args: [rec.campaign_id, rec.payload_sha256, '{}'] };
    case 'donation_proof':
      return { fn: 'RegisterDonationProof', args: [rec.donation_id, rec.campaign_id, rec.payload_sha256, '{"kind":"donation"}'] };
    case 'document_hash':
      return { fn: 'RegisterDocumentHash', args: [rec.document_id, rec.campaign_id, rec.payload_sha256, '{"kind":"document"}'] };
    default:
      return null;
  }
}

// gRPC UNAVAILABLE (14) / DEADLINE_EXCEEDED (4): the network itself is unreachable — stop this pass.
const isConnectivity = (e) => [4, 14].includes(e?.code) || /UNAVAILABLE|DEADLINE|ECONNREFUSED|No connection/i.test(e?.message || '');

/** Anchor one blockchain_records row. Never throws; returns the updated row. */
export async function anchorRecord(rec) {
  const call = anchorCall(rec);
  if (!call) return chainRecord.markFailed(rec.id, `no anchor call known for record type ${rec.record_type}`);
  try {
    const { txId, blockNumber, org } = await fabric.submitNamed(call.fn, call.args);
    return await chainRecord.markCommitted(rec.id, { txId, blockNumber, org });
  } catch (e) {
    const msg = String(e.details?.[0]?.message || e.message);
    const row = await chainRecord.markFailed(rec.id, msg);
    row.connectivity = isConnectivity(e);
    return row;
  }
}

let running = false;

/** One pass over due records (pending > 30 s old, or failed whose backoff elapsed). */
export async function retryBacklog({ limit = 100 } = {}) {
  if (!fabric.isEnabled()) return { skipped: 'fabric_disabled' };
  if (running) return { skipped: 'already_running' };
  running = true;
  const out = { attempted: 0, committed: 0, failed: 0, stoppedEarly: false };
  try {
    const { rows } = await query(
      `SELECT * FROM blockchain_records b
       WHERE commit_status <> 'committed'
         AND (next_attempt_at IS NULL OR next_attempt_at <= now())
         AND created_at < now() - interval '30 seconds'
         -- keep ledger order per milestone: never jump ahead of an earlier record still in backoff
         AND NOT (b.milestone_id IS NOT NULL AND EXISTS (
           SELECT 1 FROM blockchain_records e
           WHERE e.milestone_id = b.milestone_id AND e.commit_status <> 'committed'
             AND (e.created_at, e.id) < (b.created_at, b.id) AND e.next_attempt_at > now()))
       ORDER BY created_at, id LIMIT $1`,
      [limit],
    );
    for (const rec of rows) {
      out.attempted += 1;
      const r = await anchorRecord(rec);
      if (r?.commit_status === 'committed') out.committed += 1;
      else {
        out.failed += 1;
        if (r?.connectivity) { out.stoppedEarly = true; break; }
      }
    }
    if (!out.stoppedEarly) out.merkle = await retryMerkle();
    if (out.attempted) logger.info(`chain sync: ${JSON.stringify(out)}`);
    return out;
  } finally {
    running = false;
  }
}

/** Backlog of records not yet on the ledger, by type and status. */
export async function backlog() {
  const { rows } = await query(
    `SELECT record_type, commit_status, count(*)::int AS n, min(created_at) AS oldest, max(attempts)::int AS max_attempts
     FROM blockchain_records WHERE commit_status <> 'committed' GROUP BY 1, 2 ORDER BY 1, 2`,
  );
  const { rows: m } = await query("SELECT count(*)::int AS n FROM merkle_batches WHERE commit_status <> 'committed'");
  const { rows: a } = await query("SELECT count(*)::int AS n FROM audit_anchors WHERE commit_status <> 'committed'");
  return { records: rows, merkle_batches_pending: m[0].n, audit_anchors_pending: a[0].n, total: rows.reduce((s, r) => s + r.n, 0) + m[0].n };
}

/** Admin health view: is each organization's peer reachable, how tall is the chain, what is waiting. */
export async function status() {
  const base = {
    enabled: fabric.isEnabled(),
    channel: config.fabric.channel,
    chaincode: config.fabric.chaincode,
    backlog: await backlog(),
  };
  if (!base.enabled) return { ...base, healthy: false, orgs: [], message: 'Fabric is disabled on this server (FABRIC_ENABLED=false); records wait as pending.' };
  const orgs = await Promise.all(ORGS.map(async (org) => ({
    org, mspId: config.fabric.orgs[org].mspId, peer: config.fabric.orgs[org].peerEndpoint, ...(await fabric.pingOrg(org)),
  })));
  let height = null;
  try {
    const { chainInfo } = await import('./explorer.service.js');
    height = (await chainInfo()).height;
  } catch (e) {
    logger.warn(`chain status: could not read chain height: ${e.message}`);
  }
  const reachable = orgs.filter((o) => o.ok).length;
  return {
    ...base,
    height,
    orgs,
    // 2-of-3 endorsement: writes need at least two organizations' peers.
    healthy: reachable >= 2,
    can_write: reachable >= 2,
    message: reachable === 3 ? 'All three organizations are reachable.'
      : reachable === 2 ? 'One organization is unreachable; writes still commit (2-of-3 endorsement).'
        : 'Fewer than two organizations are reachable; writes are queued and retried automatically.',
  };
}
