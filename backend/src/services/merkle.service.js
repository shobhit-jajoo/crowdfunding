// Merkle batching of donation proofs.
// createBatch(): take every captured donation proof not yet batched (oldest first, capped), build a
// tree, persist batch + leaves atomically, then anchor the ROOT on Fabric (one tx for N donations).
// getDonationProof(): the inclusion proof a donor (or anyone) can recompute independently.
import { query, withTransaction } from '../db/pool.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';
import { buildTree, proofFor, verifyProof } from '../utils/merkle.js';
import * as fabric from '../fabric/fabricService.js';
import * as audit from './audit.service.js';

const MAX_LEAVES = 1024;

export async function anchorBatch(batch) {
  if (!fabric.isEnabled()) return batch;
  try {
    const { txId, blockNumber, org } = await fabric.registerMerkleRoot(batch.id, batch.root, batch.leaf_count, { kind: 'donation_batch' });
    const { rows } = await query(
      `UPDATE merkle_batches SET commit_status='committed', fabric_tx_id=$2, block_number=$3, fabric_msp_id=$4, committed_at=now(), error=NULL
       WHERE id=$1 RETURNING *`,
      [batch.id, txId, blockNumber, org],
    );
    logger.info(`Merkle batch ${batch.id} (${batch.leaf_count} donations) anchored: tx=${txId} block=${blockNumber}`);
    return rows[0];
  } catch (e) {
    const { rows } = await query(`UPDATE merkle_batches SET commit_status='failed', error=$2 WHERE id=$1 RETURNING *`, [batch.id, String(e.message).slice(0, 1000)]);
    logger.error(`Anchoring Merkle batch ${batch.id} failed: ${e.message}`);
    return rows[0];
  }
}

/** Batch all unbatched donation proofs. Returns the batch summary, or { created: false } if nothing to do. */
export async function createBatch({ actorId = null } = {}) {
  const batch = await withTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('ft_merkle_batch'))"); // one batcher at a time
    const { rows: leaves } = await client.query(
      `SELECT b.donation_id, b.payload_sha256 AS leaf_hash
       FROM blockchain_records b
       JOIN donations d ON d.id = b.donation_id AND d.status = 'captured'
       LEFT JOIN merkle_leaves m ON m.donation_id = b.donation_id
       WHERE b.record_type = 'donation_proof' AND m.donation_id IS NULL
       ORDER BY d.captured_at, b.donation_id
       LIMIT $1`,
      [MAX_LEAVES],
    );
    if (!leaves.length) return null;
    const { root } = buildTree(leaves.map((l) => l.leaf_hash));
    const { rows } = await client.query('INSERT INTO merkle_batches (root, leaf_count) VALUES ($1,$2) RETURNING *', [root, leaves.length]);
    const b = rows[0];
    for (let i = 0; i < leaves.length; i++) {
      await client.query('INSERT INTO merkle_leaves (batch_id, leaf_index, donation_id, leaf_hash) VALUES ($1,$2,$3,$4)', [b.id, i, leaves[i].donation_id, leaves[i].leaf_hash]);
    }
    return b;
  });
  if (!batch) return { created: false };
  await audit.record('chain.merkle_batch_created', { actorId, entityType: 'merkle_batch', entityId: batch.id, metadata: { root: batch.root, leafCount: batch.leaf_count } });
  const anchored = await anchorBatch(batch);
  return { created: true, batch: view(anchored) };
}

function view(b) {
  return {
    id: b.id, root: b.root, leaf_count: b.leaf_count, scheme: b.scheme, created_at: b.created_at,
    chain: { status: b.commit_status, tx_id: b.fabric_tx_id, signed_by_org: b.fabric_msp_id ?? null, block_number: b.block_number != null ? Number(b.block_number) : null, committed_at: b.committed_at },
  };
}

/** Inclusion proof for one donation, plus a live ledger check of the root when Fabric is reachable. */
export async function getDonationProof(donationId) {
  const { rows } = await query(
    `SELECT m.leaf_index, m.leaf_hash, b.* FROM merkle_leaves m JOIN merkle_batches b ON b.id = m.batch_id
     WHERE m.donation_id = $1`,
    [donationId],
  );
  if (!rows[0]) throw ApiError.notFound('This donation has not been included in a Merkle batch yet');
  const row = rows[0];
  const { rows: leaves } = await query('SELECT leaf_hash FROM merkle_leaves WHERE batch_id=$1 ORDER BY leaf_index', [row.id]);
  const { root, levels } = buildTree(leaves.map((l) => l.leaf_hash));
  if (root !== row.root) throw new ApiError(500, 'Stored Merkle batch is inconsistent'); // tamper tripwire
  const proof = proofFor(levels, row.leaf_index);

  let onchainRoot = null;
  let message = row.commit_status === 'committed' ? 'Blockchain verification is currently unavailable.' : 'Batch root not anchored yet.';
  if (row.commit_status === 'committed' && fabric.isEnabled()) {
    try {
      onchainRoot = (await fabric.readMerkleRoot(row.id)).payloadHash;
      message = 'Root read live from the Fabric ledger.';
    } catch (e) {
      message = `Could not reach the blockchain: ${e.message}`;
    }
  }
  return {
    donation_id: donationId,
    leaf_hash: row.leaf_hash,
    leaf_index: row.leaf_index,
    proof,
    root: row.root,
    proof_valid: verifyProof(row.leaf_hash, proof, row.root),
    onchain_root: onchainRoot,
    verified_on_chain: onchainRoot !== null && onchainRoot === row.root,
    message,
    batch: view(row),
    how_to_verify: 'node = SHA-256(0x00 || leaf); for each step: node = SHA-256(0x01 || left || right) using the sibling on the given side; the result must equal root.',
  };
}

export async function retryAnchors() {
  const { rows } = await query("SELECT * FROM merkle_batches WHERE commit_status IN ('pending','failed') ORDER BY created_at LIMIT 20");
  let committed = 0;
  for (const b of rows) if ((await anchorBatch(b))?.commit_status === 'committed') committed += 1;
  return { attempted: rows.length, committed };
}
