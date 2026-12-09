#!/usr/bin/env node
// Re-anchor existing records after a ledger migration (e.g. the Phase 5 move from the Org1/Org2 test
// network to the FundTrace three-org network). Usage: npm run chain:reanchor   (FABRIC_ENABLED=true)
//
// Safety rule: we re-commit the hash that was ORIGINALLY recorded (blockchain_records.payload_sha256 /
// merkle_batches.root) — never a hash recomputed from today's data. Recomputing would quietly
// "bless" any tampering that happened since the original commit. Verification afterwards still
// recomputes from current data and will flag any mismatch.
// Re-anchored records are tagged { reanchored: true } in their on-chain metadata (honest provenance:
// the new ledger's timestamp is the re-anchor time, not the original event time).
import { pool, query } from '../src/db/pool.js';
import { config } from '../src/config/env.js';
import * as fabric from '../src/fabric/fabricService.js';
import * as chainRecord from '../src/models/chainRecord.model.js';
import { retryPendingProofs } from '../src/services/donation.service.js';
import { retryPendingAnchors as retryDocAnchors } from '../src/services/document.service.js';
import { retryAnchors as retryMerkle } from '../src/services/merkle.service.js';
import { anchorAuditHead } from '../src/services/auditAnchor.service.js';
import { anchorRecord } from '../src/services/chainSync.service.js';

if (!fabric.isEnabled()) {
  console.error('FABRIC_ENABLED is false — nothing can be anchored. Set it to true and export identities first.');
  process.exit(1);
}
const ch = config.fabric.channel;
const out = {};

// 1) Anything labelled with another channel (pending ones too — they will be committed on THIS channel),
//    or committed before org identities existed, belongs to a retired ledger.
out.recordsReset = (await query(
  `UPDATE blockchain_records
   SET commit_status='pending', fabric_tx_id=NULL, block_number=NULL, committed_at=NULL,
       fabric_channel=$1, fabric_chaincode=$2, error='re-anchor: previous ledger retired'
   WHERE fabric_channel IS DISTINCT FROM $1 OR (commit_status = 'committed' AND fabric_msp_id IS NULL)`,
  [ch, config.fabric.chaincode],
)).rowCount;
out.batchesReset = (await query(
  `UPDATE merkle_batches SET commit_status='pending', fabric_tx_id=NULL, block_number=NULL, committed_at=NULL,
          error='re-anchor: previous ledger retired'
   WHERE commit_status <> 'pending' AND fabric_msp_id IS NULL`,
)).rowCount;

// 2) Campaign commitments (signed by VerificationMSP) — re-commit the stored hash.
const { rows: camps } = await query(
  `SELECT * FROM blockchain_records WHERE record_type='campaign_registered' AND commit_status <> 'committed' ORDER BY created_at`,
);
out.campaigns = { attempted: camps.length, committed: 0 };
for (const r of camps) {
  try {
    const { txId, blockNumber, org } = await fabric.registerCampaign(r.campaign_id, r.payload_sha256, { reanchored: true });
    await chainRecord.markCommitted(r.id, { txId, blockNumber, org });
    out.campaigns.committed += 1;
  } catch (e) {
    await chainRecord.markFailed(r.id, e.message);
    console.error(`campaign ${r.campaign_id}: ${e.message}`);
  }
}

// 3) Donation proofs, documents (PlatformMSP) and Merkle roots — existing retry paths use stored hashes.
async function drain(fn) {
  const total = { attempted: 0, committed: 0 };
  for (;;) {
    const r = await fn();
    total.attempted += r.attempted;
    total.committed += r.committed;
    if (!r.attempted || r.committed === 0) return total;
  }
}
out.donations = await drain(() => retryPendingProofs(100));
out.documents = await drain(() => retryDocAnchors(100));
out.merkleBatches = await drain(() => retryMerkle());

// 3b) Milestone submissions/decisions, payout references, completions (Phase 7) — the stored chaincode call
//     (anchor_args) in creation order, because the ledger enforces submission -> decision -> transfer.
const { rows: ms } = await query(
  `SELECT * FROM blockchain_records WHERE commit_status <> 'committed'
     AND record_type IN ('milestone_submitted','milestone_approved','milestone_rejected','fund_transfer_ref','campaign_completed')
   ORDER BY created_at, id`,
);
out.milestones = { attempted: ms.length, committed: 0 };
for (const r of ms) {
  const res = await anchorRecord(r);
  if (res?.commit_status === 'committed') out.milestones.committed += 1;
  else console.error(`${r.record_type} ${r.id}: ${res?.error}`);
}

// 4) Fresh audit-head anchor (AuditorMSP) covering everything so far.
const a = await anchorAuditHead();
out.auditAnchor = { anchored: a.anchored, reason: a.reason ?? null, seq: a.anchor?.seq ?? null };

console.log(JSON.stringify(out, null, 2));
fabric.reset();
await pool.end();
const failed = out.campaigns.attempted - out.campaigns.committed
  + out.donations.attempted - out.donations.committed
  + out.documents.attempted - out.documents.committed
  + out.milestones.attempted - out.milestones.committed;
process.exit(failed > 0 ? 2 : 0);
