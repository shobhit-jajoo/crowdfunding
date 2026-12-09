// Access to blockchain_records — the link between off-chain rows and their on-chain commitments.
import { query } from '../db/pool.js';

export async function insertPending({ recordType, campaignId = null, donationId = null, milestoneId = null, documentId = null, payloadHash, channel, chaincode }) {
  const { rows } = await query(
    `INSERT INTO blockchain_records
       (record_type, campaign_id, donation_id, milestone_id, document_id, payload_sha256, fabric_channel, fabric_chaincode, commit_status)
     VALUES ($1::chain_record_type,$2,$3,$4,$5,$6,$7,$8,'pending')
     RETURNING *`,
    [recordType, campaignId, donationId, milestoneId, documentId, payloadHash, channel, chaincode],
  );
  return rows[0];
}

export async function markCommitted(id, { txId, blockNumber, org = null }) {
  const { rows } = await query(
    `UPDATE blockchain_records
     SET commit_status='committed', fabric_tx_id=$2, block_number=$3, fabric_msp_id=$4, committed_at=now(), error=NULL
     WHERE id=$1 RETURNING *`,
    [id, txId, blockNumber ?? null, org],
  );
  return rows[0];
}

// Failure schedules the next automatic retry with exponential backoff (2, 4, 8 … capped at 60 minutes).
export async function markFailed(id, errorMsg) {
  const { rows } = await query(
    `UPDATE blockchain_records
     SET commit_status='failed', error=$2, attempts = attempts + 1,
         next_attempt_at = now() + make_interval(mins => LEAST(60, power(2, attempts + 1)::int))
     WHERE id=$1 RETURNING *`,
    [id, String(errorMsg).slice(0, 1000)],
  );
  return rows[0];
}

// Latest record for a campaign of a given type.
export async function getForCampaign(campaignId, recordType = 'campaign_registered') {
  const { rows } = await query(
    `SELECT * FROM blockchain_records
     WHERE campaign_id=$1 AND record_type=$2::chain_record_type
     ORDER BY created_at DESC LIMIT 1`,
    [campaignId, recordType],
  );
  return rows[0] || null;
}

export async function listRecent(limit = 50) {
  const { rows } = await query(
    `SELECT * FROM blockchain_records ORDER BY created_at DESC LIMIT $1`,
    [limit],
  );
  return rows;
}

export async function getForDonation(donationId) {
  const { rows } = await query(
    `SELECT * FROM blockchain_records
     WHERE donation_id=$1 AND record_type='donation_proof'
     ORDER BY created_at DESC LIMIT 1`,
    [donationId],
  );
  return rows[0] || null;
}

// Donation proofs that still need anchoring (for the retry sweep).
export async function listUnanchoredDonationProofs(limit = 50) {
  const { rows } = await query(
    `SELECT * FROM blockchain_records
     WHERE record_type='donation_proof' AND commit_status IN ('pending','failed')
     ORDER BY created_at ASC LIMIT $1`,
    [limit],
  );
  return rows;
}

export async function getForDocument(documentId) {
  const { rows } = await query(
    `SELECT * FROM blockchain_records WHERE document_id=$1 AND record_type='document_hash'
     ORDER BY created_at DESC LIMIT 1`,
    [documentId],
  );
  return rows[0] || null;
}

export async function listUnanchored(recordType, limit = 50) {
  const { rows } = await query(
    `SELECT * FROM blockchain_records
     WHERE record_type=$1::chain_record_type AND commit_status IN ('pending','failed')
     ORDER BY created_at ASC LIMIT $2`,
    [recordType, limit],
  );
  return rows;
}
