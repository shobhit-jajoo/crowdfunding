// Campaign supporting documents: encrypted at rest, hash-anchored on Fabric, publicly verifiable by hash.
// Authorization (object level):
//   upload/delete — the campaign owner, only while draft/rejected (approved evidence is frozen)
//   milestone evidence (Phase 7) — the owner, while the campaign is live and that milestone is open
//                   (planned / rejected); it is permanent once uploaded (it is hash-anchored evidence)
//   download      — owner, administrators, auditors (every download is audited)
//   metadata      — public for public campaigns (label, type, size, SHA-256, chain status; NOT file names)
import crypto from 'node:crypto';
import { query, withTransaction } from '../db/pool.js';
import { ApiError } from '../utils/ApiError.js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { encryptDocument, decryptDocument, sniffType } from '../utils/docCrypto.js';
import { putPrivate, getPrivate, removePrivate, docKey } from '../media/privateStorage.js';
import * as campaignModel from '../models/campaign.model.js';
import * as chainRecord from '../models/chainRecord.model.js';
import * as fabric from '../fabric/fabricService.js';
import * as audit from './audit.service.js';

const EDITABLE = ['draft', 'rejected'];
const PUBLIC = ['active', 'approved', 'completed'];
const STAFF = ['administrator', 'auditor'];
const MAX_EVIDENCE_PER_MILESTONE = 5;

async function loadCampaign(id) {
  const c = await campaignModel.getById(id);
  if (!c) throw ApiError.notFound('Campaign not found');
  return c;
}

function view(row, chain, { includePrivate = false } = {}) {
  return {
    id: row.id,
    label: row.label,
    doc_type: row.doc_type,
    mime_type: row.mime_type,
    size_bytes: Number(row.size_bytes),
    sha256: row.sha256_hex,
    created_at: row.created_at,
    chain: chain ? { status: chain.commit_status, tx_id: chain.fabric_tx_id, signed_by_org: chain.fabric_msp_id ?? null, block_number: chain.block_number != null ? Number(chain.block_number) : null } : null,
    ...(includePrivate ? { original_name: row.original_name } : {}),
  };
}

async function rowsWithChain(campaignId) {
  const { rows } = await query(
    `SELECT d.*, b.commit_status, b.fabric_tx_id, b.fabric_msp_id, b.block_number
     FROM documents d
     LEFT JOIN LATERAL (SELECT commit_status, fabric_tx_id, fabric_msp_id, block_number FROM blockchain_records
                        WHERE document_id = d.id AND record_type = 'document_hash'
                        ORDER BY created_at DESC LIMIT 1) b ON TRUE
     WHERE d.campaign_id = $1 AND d.milestone_id IS NULL ORDER BY d.created_at`,
    [campaignId],
  );
  return rows;
}

export async function list(campaignId, requester) {
  const c = await loadCampaign(campaignId);
  const privileged = requester && (requester.id === c.creator_id || STAFF.includes(requester.role));
  if (!PUBLIC.includes(c.status) && !privileged) throw ApiError.notFound('Campaign not found');
  return (await rowsWithChain(campaignId)).map((r) => view(r, r.commit_status ? r : null, { includePrivate: privileged }));
}

/** Evidence documents of one milestone (with chain status), oldest first. */
export async function listForMilestone(milestoneId, { includePrivate = false } = {}) {
  const { rows } = await query(
    `SELECT d.*, b.commit_status, b.fabric_tx_id, b.fabric_msp_id, b.block_number
     FROM documents d
     LEFT JOIN LATERAL (SELECT commit_status, fabric_tx_id, fabric_msp_id, block_number FROM blockchain_records
                        WHERE document_id = d.id AND record_type = 'document_hash'
                        ORDER BY created_at DESC LIMIT 1) b ON TRUE
     WHERE d.milestone_id = $1 ORDER BY d.created_at`,
    [milestoneId],
  );
  return rows.map((r) => view(r, r.commit_status ? r : null, { includePrivate }));
}

/** Anchor one document hash on Fabric. Never throws; updates the chain record. */
export async function anchorDocument(record) {
  if (!fabric.isEnabled()) return record;
  try {
    const { txId, blockNumber, org } = await fabric.registerDocumentHash(record.document_id, record.campaign_id, record.payload_sha256, { kind: 'document' });
    logger.info(`Document ${record.document_id} anchored: tx=${txId} block=${blockNumber}`);
    return chainRecord.markCommitted(record.id, { txId, blockNumber, org });
  } catch (e) {
    logger.error(`Anchoring document ${record.document_id} failed: ${e.message}`);
    return chainRecord.markFailed(record.id, e.message);
  }
}

export async function upload(campaignId, user, file, { label, doc_type }, ctx = {}, { milestoneId = null } = {}) {
  const c = await loadCampaign(campaignId);
  if (c.creator_id !== user.id) throw ApiError.forbidden('You can only add documents to your own campaigns');
  if (milestoneId) {
    if (c.status !== 'active') throw ApiError.conflict('Milestone evidence can only be added while the campaign is live');
    const { rows: ms } = await query('SELECT status FROM milestones WHERE id=$1 AND campaign_id=$2', [milestoneId, campaignId]);
    if (!ms[0]) throw ApiError.notFound('Milestone not found');
    if (!['planned', 'rejected'].includes(ms[0].status)) throw ApiError.conflict(`Evidence cannot be added to a milestone that is ${ms[0].status}`);
  } else if (!EDITABLE.includes(c.status)) {
    throw ApiError.conflict('Documents can only be changed while the campaign is a draft or rejected');
  }
  if (!file?.buffer?.length) throw ApiError.badRequest('Choose a file to upload');

  const type = sniffType(file.buffer);
  if (!type) throw ApiError.badRequest('Only PDF, JPEG or PNG documents are accepted');
  if (!milestoneId) {
    const { rows: cnt } = await query('SELECT count(*)::int n FROM documents WHERE campaign_id=$1 AND milestone_id IS NULL', [campaignId]);
    if (cnt[0].n >= config.docs.maxPerCampaign) throw ApiError.conflict(`A campaign can have at most ${config.docs.maxPerCampaign} documents`);
  }

  const docId = crypto.randomUUID();
  const enc = encryptDocument(docId, file.buffer);
  const { rows: dup } = await query('SELECT 1 FROM documents WHERE campaign_id=$1 AND sha256_hex=$2', [campaignId, enc.sha256]);
  if (dup.length) throw ApiError.conflict('This document is already attached to the campaign');

  const key = docKey(campaignId, docId);
  await putPrivate(key, enc.blob);
  let row;
  let record;
  try {
    ({ row, record } = await withTransaction(async (client) => {
      if (milestoneId) {
        // Re-check under the milestone row lock that submit() also takes, so evidence can never slip in
        // after a submission's commitment was computed, and concurrent uploads cannot pass the cap.
        const { rows: [m] } = await client.query('SELECT status FROM milestones WHERE id=$1 FOR UPDATE', [milestoneId]);
        if (!['planned', 'rejected'].includes(m.status)) throw ApiError.conflict(`Evidence cannot be added to a milestone that is ${m.status}`);
        const { rows: cnt } = await client.query('SELECT count(*)::int n FROM documents WHERE milestone_id=$1', [milestoneId]);
        if (cnt[0].n >= MAX_EVIDENCE_PER_MILESTONE) throw ApiError.conflict(`A milestone can have at most ${MAX_EVIDENCE_PER_MILESTONE} evidence documents`);
      }
      const ins = await client.query(
        `INSERT INTO documents (id, campaign_id, uploaded_by, original_name, mime_type, size_bytes, storage_key,
                                sha256_hex, is_encrypted, enc_iv_hex, enc_tag_hex, wrapped_key, label, doc_type, milestone_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,TRUE,$9,$10,$11,$12,$13,$14) RETURNING *`,
        [docId, campaignId, user.id, String(file.originalname || `document.${type.ext}`).slice(0, 200), type.mime, file.buffer.length,
          key, enc.sha256, enc.ivHex, enc.tagHex, enc.wrappedKey, label, doc_type, milestoneId],
      );
      const rec = await client.query(
        `INSERT INTO blockchain_records (record_type, campaign_id, document_id, payload_sha256, fabric_channel, fabric_chaincode, commit_status)
         VALUES ('document_hash', $1, $2, $3, $4, $5, 'pending') RETURNING *`,
        [campaignId, docId, enc.sha256, config.fabric.channel, config.fabric.chaincode],
      );
      return { row: ins.rows[0], record: rec.rows[0] };
    }));
  } catch (e) {
    await removePrivate(key).catch(() => {});
    if (e.code === '23505') throw ApiError.conflict('This document is already attached to the campaign');
    throw e;
  }
  await audit.record('document.uploaded', { actorId: user.id, entityType: 'document', entityId: docId, metadata: { campaignId, milestoneId, sha256: enc.sha256, type: type.mime }, ip: ctx.ip });
  anchorDocument(record).catch(() => {});
  return view(row, record, { includePrivate: true });
}

export async function download(campaignId, docId, user, ctx = {}) {
  const c = await loadCampaign(campaignId);
  const allowed = user.id === c.creator_id || STAFF.includes(user.role);
  const { rows } = await query('SELECT * FROM documents WHERE id=$1 AND campaign_id=$2', [docId, campaignId]);
  const row = rows[0];
  if (!row || !allowed) throw ApiError.notFound('Document not found'); // don't reveal existence to outsiders
  let plain;
  try {
    plain = decryptDocument(row, await getPrivate(row.storage_key));
  } catch (e) {
    await audit.record('document.integrity_failed', { actorId: user.id, entityType: 'document', entityId: docId, metadata: { error: e.message }, ip: ctx.ip });
    audit.alert('document.integrity_failed', { docId });
    throw new ApiError(500, 'This document failed its integrity check and cannot be served');
  }
  await audit.record('document.downloaded', { actorId: user.id, entityType: 'document', entityId: docId, metadata: { campaignId }, ip: ctx.ip });
  return { buffer: plain, mime: row.mime_type, sha256: row.sha256_hex, filename: row.original_name };
}

export async function remove(campaignId, docId, user, ctx = {}) {
  const c = await loadCampaign(campaignId);
  if (c.creator_id !== user.id) throw ApiError.forbidden('You can only remove documents from your own campaigns');
  if (!EDITABLE.includes(c.status)) throw ApiError.conflict('Documents can only be changed while the campaign is a draft or rejected');
  const { rows } = await query('SELECT * FROM documents WHERE id=$1 AND campaign_id=$2', [docId, campaignId]);
  if (!rows[0]) throw ApiError.notFound('Document not found');
  if (rows[0].milestone_id) throw ApiError.conflict('Milestone evidence is permanent once uploaded');
  await query('DELETE FROM documents WHERE id=$1', [docId]); // chain record keeps the hash (document_id → NULL)
  await removePrivate(rows[0].storage_key).catch((e) => logger.warn(`doc blob delete failed: ${e.message}`));
  await audit.record('document.removed', { actorId: user.id, entityType: 'document', entityId: docId, metadata: { campaignId, sha256: rows[0].sha256_hex }, ip: ctx.ip });
}

/**
 * Public verification by hash. Returns matching documents of PUBLIC campaigns with their ledger
 * status; when Fabric is reachable the ledger is consulted live (`verified_on_chain`).
 */
export async function verifyHash(sha256) {
  const { rows } = await query(
    `SELECT d.id, d.label, d.doc_type, d.mime_type, d.size_bytes, d.created_at, d.campaign_id,
            c.title AS campaign_title, b.commit_status, b.fabric_tx_id, b.block_number, b.committed_at
     FROM documents d JOIN campaigns c ON c.id = d.campaign_id
     LEFT JOIN LATERAL (SELECT commit_status, fabric_tx_id, block_number, committed_at FROM blockchain_records
                        WHERE document_id = d.id AND record_type = 'document_hash'
                        ORDER BY created_at DESC LIMIT 1) b ON TRUE
     WHERE d.sha256_hex = $1 AND c.status IN ('active','approved','completed')`,
    [sha256],
  );
  let ledger = null;
  let ledgerMessage = 'Blockchain verification is currently unavailable.';
  if (fabric.isEnabled()) {
    try {
      ledger = await fabric.findDocumentsByHash(sha256);
      ledgerMessage = 'Checked live against the Fabric ledger.';
    } catch (e) {
      ledgerMessage = `Could not reach the blockchain: ${e.message}`;
    }
  }
  const onLedger = new Set((ledger || []).map((r) => r.refId));
  return {
    sha256,
    found: rows.length > 0,
    ledger_checked: ledger !== null,
    message: ledgerMessage,
    matches: rows.map((r) => ({
      document_id: r.id,
      label: r.label,
      doc_type: r.doc_type,
      mime_type: r.mime_type,
      size_bytes: Number(r.size_bytes),
      uploaded_at: r.created_at,
      campaign: { id: r.campaign_id, title: r.campaign_title },
      chain: { status: r.commit_status || 'pending', tx_id: r.fabric_tx_id, block_number: r.block_number != null ? Number(r.block_number) : null, committed_at: r.committed_at },
      verified_on_chain: ledger !== null && onLedger.has(r.id),
    })),
  };
}

export async function retryPendingAnchors(limit = 50) {
  if (!fabric.isEnabled()) throw new ApiError(503, 'Blockchain anchoring is disabled on this server');
  const pending = await chainRecord.listUnanchored('document_hash', limit);
  let committed = 0;
  for (const r of pending) {
    if (!r.document_id) continue;
    const out = await anchorDocument(r);
    if (out?.commit_status === 'committed') committed += 1;
  }
  return { attempted: pending.length, committed };
}
