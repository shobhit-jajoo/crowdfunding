// Audit-log head anchoring (Phase 5) — external tamper evidence for the hash-chained audit_log.
//
// audit_log is append-only and hash-chained inside Postgres, but someone with full database control
// could still rewrite the whole chain consistently. Periodically committing the chain HEAD to Fabric,
// signed by the Independent Auditor organization, closes that gap: once seq N is anchored, changing any
// entry <= N (or deleting entries) no longer matches the ledger. The chaincode also refuses to move a
// stream backwards (rollback) or to give a seq a second hash (fork).
//
// Stream = the genesis entry_hash of the audit chain. A reset database is a new stream; the old stream
// stays visible on the ledger (GetAuditStreams), so a reset cannot pass silently.
// Scope = which deployment's audit log a stream belongs to (AUDIT_ANCHOR_SCOPE, default: a hash of the
// database name). It is written into every anchor's on-chain metadata, so verification compares only
// streams of the SAME deployment (several databases may share one ledger, e.g. dev + test). Someone who
// rewrites this database stays in this scope and cannot alter the scope of anchors already on the ledger.
import { createHash } from 'node:crypto';
import { query, withTransaction } from '../db/pool.js';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import * as fabric from '../fabric/fabricService.js';
import * as audit from './audit.service.js';

let scopeCache = null;
export async function auditScope() {
  if (scopeCache) return scopeCache;
  const name = config.fabric.auditAnchorScope || (await query('SELECT current_database() AS d')).rows[0].d;
  scopeCache = createHash('sha256').update(`fundtrace-audit-scope:${name}`).digest('hex');
  return scopeCache;
}

async function currentHead() {
  const { rows } = await query(
    `SELECT (SELECT entry_hash FROM audit_log ORDER BY seq ASC LIMIT 1)  AS stream_id,
            (SELECT seq        FROM audit_log ORDER BY seq DESC LIMIT 1) AS seq,
            (SELECT entry_hash FROM audit_log ORDER BY seq DESC LIMIT 1) AS head_hash`,
  );
  const r = rows[0];
  return r.stream_id ? { streamId: r.stream_id, seq: Number(r.seq), headHash: r.head_hash } : null;
}

function view(a) {
  return {
    id: a.id,
    stream_id: a.stream_id,
    seq: Number(a.seq),
    head_hash: a.head_hash,
    status: a.commit_status,
    tx_id: a.fabric_tx_id,
    block_number: a.block_number != null ? Number(a.block_number) : null,
    signed_by_org: a.fabric_msp_id,
    committed_at: a.committed_at,
    error: a.error,
    created_at: a.created_at,
  };
}

/**
 * Anchor the current audit-chain head on Fabric (as AuditorMSP). Never throws for chain errors.
 * Refuses to anchor a chain that does not verify — anchoring a tampered head would launder it.
 */
export async function anchorAuditHead({ actorId = null } = {}) {
  if (!fabric.isEnabled()) return { anchored: false, reason: 'fabric_disabled' };

  const chain = await audit.verifyChain();
  if (!chain.ok) {
    await audit.record('audit.chain_broken', { actorId, metadata: { brokenAtSeq: chain.brokenAtSeq, during: 'anchor' } });
    return { anchored: false, reason: 'chain_broken', brokenAtSeq: chain.brokenAtSeq };
  }
  const head = await currentHead();
  if (!head) return { anchored: false, reason: 'empty' };

  const row = await withTransaction(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('ft_audit_anchor'))"); // one anchorer at a time
    const { rows: last } = await c.query(
      `SELECT * FROM audit_anchors WHERE stream_id=$1 AND commit_status='committed' ORDER BY seq DESC LIMIT 1`,
      [head.streamId],
    );
    if (last[0] && Number(last[0].seq) >= head.seq) return { upToDate: last[0] };
    const { rows } = await c.query(
      `INSERT INTO audit_anchors (stream_id, seq, head_hash) VALUES ($1,$2,$3)
       ON CONFLICT (stream_id, seq) DO UPDATE SET error = audit_anchors.error
       RETURNING *`,
      [head.streamId, head.seq, head.headHash],
    );
    return { pending: rows[0] };
  });
  if (row.upToDate) return { anchored: false, reason: 'up_to_date', anchor: view(row.upToDate) };

  const a = row.pending;
  if (a.head_hash !== head.headHash) {
    // The DB already holds a different hash for this seq: the chain was rewritten after a previous attempt.
    await audit.record('audit.chain_broken', { actorId, metadata: { seq: head.seq, during: 'anchor', reason: 'head_hash_changed' } });
    return { anchored: false, reason: 'head_changed', anchor: view(a) };
  }
  try {
    const { txId, blockNumber, org } = await fabric.anchorAuditHead(a.stream_id, Number(a.seq), a.head_hash, { entries: chain.entries, scope: await auditScope() });
    const { rows } = await query(
      `UPDATE audit_anchors SET commit_status='committed', fabric_tx_id=$2, block_number=$3, fabric_msp_id=$4, committed_at=now(), error=NULL
       WHERE id=$1 RETURNING *`,
      [a.id, txId, blockNumber, org],
    );
    logger.info(`Audit head seq=${a.seq} anchored by ${org}: tx=${txId} block=${blockNumber}`);
    return { anchored: true, anchor: view(rows[0]) };
  } catch (e) {
    const { rows } = await query(`UPDATE audit_anchors SET commit_status='failed', error=$2 WHERE id=$1 RETURNING *`, [a.id, String(e.message).slice(0, 1000)]);
    logger.error(`Anchoring audit head seq=${a.seq} failed: ${e.message}`);
    return { anchored: false, reason: 'chain_error', anchor: view(rows[0]) };
  }
}

/**
 * Independent check: does the database's audit log still match what the Auditor org anchored?
 *  - chain_intact: the whole audit_log hash chain recomputes
 *  - per anchor:   db_match (audit_log row at seq still has the anchored hash) and on_chain_match
 *  - rollback:     the ledger's latest anchor for this stream is beyond the database's last entry
 *  - stream reset: the ledger holds anchors for ANOTHER audit stream. A wholesale rewrite of audit_log
 *                  produces a new genesis (= new stream), so any stream that is not the current one and
 *                  not explicitly acknowledged as retired (AUDIT_ANCHOR_RETIRED_STREAMS) fails verification.
 */
export async function verifyAnchors({ limit = 20, acknowledgedStreams = [] } = {}) {
  const chain = await audit.verifyChain();
  const head = await currentHead();
  const { rows } = await query(
    `SELECT a.*, l.entry_hash AS db_hash
     FROM audit_anchors a LEFT JOIN audit_log l ON l.seq = a.seq
     WHERE a.commit_status = 'committed' ${head ? 'AND a.stream_id = $2' : ''}
     ORDER BY a.seq DESC LIMIT $1`,
    head ? [Math.min(limit, 100), head.streamId] : [Math.min(limit, 100)],
  );

  let ledgerLatest = null;
  let ledgerChecked = false;
  const anchors = [];
  for (const r of rows) {
    const item = { ...view(r), db_match: r.db_hash === r.head_hash, on_chain_match: null };
    if (fabric.isEnabled()) {
      try {
        const onchain = await fabric.readAuditAnchor(r.stream_id, Number(r.seq));
        item.on_chain_match = onchain.payloadHash === r.head_hash;
        ledgerChecked = true;
      } catch (e) {
        item.on_chain_match = false;
        item.on_chain_error = e.message.slice(0, 200);
      }
    }
    anchors.push(item);
  }
  if (head && fabric.isEnabled()) {
    try {
      ledgerLatest = await fabric.getLatestAuditAnchor(head.streamId);
      ledgerChecked = true;
    } catch (e) {
      logger.warn(`Could not read latest audit anchor from the ledger: ${e.message}`);
    }
  }
  let unexplainedStreams = [];
  if (fabric.isEnabled()) {
    try {
      const retired = new Set([...config.fabric.retiredAuditStreams, ...acknowledgedStreams]);
      const scope = await auditScope();
      const streams = await fabric.getAuditStreams();
      unexplainedStreams = streams
        .filter((s) => s.metadata.scope === scope)
        .filter((s) => s.metadata.streamId !== head?.streamId && !retired.has(s.metadata.streamId))
        .map((s) => ({ stream_id: s.metadata.streamId, last_seq: s.metadata.seq, last_tx_id: s.txId, anchored_at: s.timestamp }));
      ledgerChecked = true;
    } catch (e) {
      logger.warn(`Could not list audit streams on the ledger: ${e.message}`);
    }
  }
  const rollback = Boolean(ledgerLatest && head && ledgerLatest.metadata.seq > head.seq);
  const ok = chain.ok && !rollback && unexplainedStreams.length === 0
    && anchors.every((a) => a.db_match && a.on_chain_match !== false);
  if (!ok) {
    await audit.record('audit.chain_broken', {
      metadata: { during: 'anchor_verify', chainOk: chain.ok, rollback, unexplainedStreams: unexplainedStreams.length },
    });
  }
  return {
    ok,
    ledger_checked: ledgerChecked,
    chain_intact: chain.ok,
    broken_at_seq: chain.ok ? null : chain.brokenAtSeq,
    db_head: head,
    ledger_latest: ledgerLatest ? { seq: ledgerLatest.metadata.seq, head_hash: ledgerLatest.payloadHash, tx_id: ledgerLatest.txId, signed_by_org: ledgerLatest.submitterMsp } : null,
    rollback_detected: rollback,
    stream_reset_detected: unexplainedStreams.length > 0,
    unexplained_streams: unexplainedStreams,
    anchors,
  };
}
