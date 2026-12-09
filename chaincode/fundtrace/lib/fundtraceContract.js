'use strict';

const { Contract } = require('fabric-contract-api');
const { authorize, callerRole, describePolicy } = require('./access');

/**
 * FundTraceContract anchors tamper-evident commitments for key events.
 * It stores ONLY a payload hash + minimal, non-sensitive metadata — never PII,
 * documents, bank details or keys. Off-chain PostgreSQL rows link to these records by id.
 *
 * Authority is role-bound per organization (see ./access.js). Every record carries the MSP that
 * submitted it, so the ledger itself says WHICH organization vouched for each fact.
 *
 * Keys are composite keys under the "fundtrace" namespace, e.g. fundtrace\0campaign\0<uuid>.
 */

const HEX64 = /^[0-9a-f]{64}$/;
const REF_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const MAX_METADATA_BYTES = 4096;

function requireRefId(name, v) {
  if (typeof v !== 'string' || !REF_ID.test(v)) throw new Error(`${name} must be 1-128 chars of [A-Za-z0-9._:-]`);
}
function requireHex64(name, v) {
  if (!HEX64.test(v || '')) throw new Error(`${name} must be a lowercase hex SHA-256`);
}
function parseMetadata(json) {
  if (!json) return {};
  if (Buffer.byteLength(json) > MAX_METADATA_BYTES) throw new Error(`metadata exceeds ${MAX_METADATA_BYTES} bytes`);
  let m;
  try { m = JSON.parse(json); } catch { throw new Error('metadata must be valid JSON'); }
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw new Error('metadata must be a JSON object');
  return m;
}

class FundTraceContract extends Contract {
  constructor() {
    super('FundTraceContract');
  }

  /** Runs before EVERY transaction on every endorsing peer: default-deny org authorization. */
  async beforeTransaction(ctx) {
    authorize(ctx);
  }

  _key(ctx, type, ...ids) {
    return ctx.stub.createCompositeKey('fundtrace', [type, ...ids]);
  }

  async _get(ctx, key) {
    const bytes = await ctx.stub.getState(key);
    return bytes && bytes.length ? JSON.parse(bytes.toString()) : null;
  }

  _record(ctx, { recordType, refId, payloadHash, metadata }) {
    const ts = ctx.stub.getTxTimestamp();
    const seconds = typeof ts.seconds === 'object' && ts.seconds.toNumber ? ts.seconds.toNumber() : Number(ts.seconds);
    return {
      docType: 'commitment',
      recordType,
      refId,
      payloadHash,
      metadata: metadata || {},
      submitterMsp: ctx.clientIdentity.getMSPID(),
      txId: ctx.stub.getTxID(),
      timestamp: new Date(seconds * 1000).toISOString(),
    };
  }

  async _put(ctx, key, record) {
    await ctx.stub.putState(key, Buffer.from(JSON.stringify(record)));
  }

  // ---- Campaign commitments (VerificationMSP) ----

  async RegisterCampaign(ctx, campaignId, payloadHash, metadataJson) {
    requireRefId('campaignId', campaignId);
    requireHex64('payloadHash', payloadHash);
    const metadata = parseMetadata(metadataJson);
    const key = this._key(ctx, 'campaign', campaignId);
    const existing = await this._get(ctx, key);
    if (existing) {
      // Idempotent on identical commitments (safe to retry); reject conflicting re-registration.
      if (existing.payloadHash === payloadHash) return JSON.stringify(existing);
      throw new Error(`Campaign ${campaignId} is already registered with a different commitment`);
    }
    const record = this._record(ctx, { recordType: 'campaign_registered', refId: campaignId, payloadHash, metadata });
    await this._put(ctx, key, record);
    ctx.stub.setEvent('CampaignRegistered', Buffer.from(JSON.stringify({ campaignId, txId: record.txId })));
    return JSON.stringify(record);
  }

  async ReadCampaign(ctx, campaignId) {
    const record = await this._get(ctx, this._key(ctx, 'campaign', campaignId));
    if (!record) throw new Error(`Campaign ${campaignId} is not on the ledger`);
    return JSON.stringify(record);
  }

  async CampaignExists(ctx, campaignId) {
    const record = await this._get(ctx, this._key(ctx, 'campaign', campaignId));
    return JSON.stringify(Boolean(record));
  }

  // ---- Donation proofs (PlatformMSP) ----
  // Primary key  fundtrace:donation:<donationId>  -> commitment record
  // Index key    fundtrace:campaign~donation:<campaignId>:<donationId> -> 0x00 (lets us list per campaign)

  async RegisterDonationProof(ctx, donationId, campaignId, payloadHash, metadataJson) {
    requireRefId('donationId', donationId);
    requireRefId('campaignId', campaignId);
    requireHex64('payloadHash', payloadHash);
    const metadata = parseMetadata(metadataJson);
    const key = this._key(ctx, 'donation', donationId);
    const existing = await this._get(ctx, key);
    if (existing) {
      if (existing.payloadHash === payloadHash && existing.metadata.campaignId === campaignId) return JSON.stringify(existing);
      throw new Error(`Donation ${donationId} already has a different proof on the ledger`);
    }
    const record = this._record(ctx, {
      recordType: 'donation_proof',
      refId: donationId,
      payloadHash,
      metadata: { ...metadata, campaignId },
    });
    await this._put(ctx, key, record);
    await ctx.stub.putState(this._key(ctx, 'campaign~donation', campaignId, donationId), Buffer.from([0]));
    ctx.stub.setEvent('DonationProofRegistered', Buffer.from(JSON.stringify({ donationId, campaignId, txId: record.txId })));
    return JSON.stringify(record);
  }

  async ReadDonationProof(ctx, donationId) {
    const record = await this._get(ctx, this._key(ctx, 'donation', donationId));
    if (!record) throw new Error(`Donation ${donationId} is not on the ledger`);
    return JSON.stringify(record);
  }

  async GetCampaignDonationProofs(ctx, campaignId) {
    const results = [];
    const it = await ctx.stub.getStateByPartialCompositeKey('fundtrace', ['campaign~donation', campaignId]);
    for (let res = await it.next(); !res.done; res = await it.next()) {
      const { attributes } = ctx.stub.splitCompositeKey(res.value.key);
      const rec = await this._get(ctx, this._key(ctx, 'donation', attributes[2]));
      if (rec) results.push(rec);
    }
    await it.close();
    return JSON.stringify(results);
  }

  // ---- Document integrity (PlatformMSP; SHA-256 of the ORIGINAL file — the file never touches the chain) ----
  // Primary key  fundtrace:document:<docId>          -> commitment record
  // Index key    fundtrace:hash~doc:<sha256>:<docId> -> 0x00 (lets anyone look a file up by its hash)

  async RegisterDocumentHash(ctx, docId, campaignId, sha256, metadataJson) {
    requireRefId('docId', docId);
    requireRefId('campaignId', campaignId);
    requireHex64('sha256', sha256);
    const metadata = parseMetadata(metadataJson);
    const key = this._key(ctx, 'document', docId);
    const existing = await this._get(ctx, key);
    if (existing) {
      if (existing.payloadHash === sha256 && existing.metadata.campaignId === campaignId) return JSON.stringify(existing);
      throw new Error(`Document ${docId} already has a different hash on the ledger`);
    }
    const record = this._record(ctx, { recordType: 'document_hash', refId: docId, payloadHash: sha256, metadata: { ...metadata, campaignId } });
    await this._put(ctx, key, record);
    await ctx.stub.putState(this._key(ctx, 'hash~doc', sha256, docId), Buffer.from([0]));
    ctx.stub.setEvent('DocumentHashRegistered', Buffer.from(JSON.stringify({ docId, campaignId, txId: record.txId })));
    return JSON.stringify(record);
  }

  async ReadDocumentHash(ctx, docId) {
    const record = await this._get(ctx, this._key(ctx, 'document', docId));
    if (!record) throw new Error(`Document ${docId} is not on the ledger`);
    return JSON.stringify(record);
  }

  async FindDocumentsByHash(ctx, sha256) {
    requireHex64('sha256', sha256);
    const results = [];
    const it = await ctx.stub.getStateByPartialCompositeKey('fundtrace', ['hash~doc', sha256]);
    for (let res = await it.next(); !res.done; res = await it.next()) {
      const { attributes } = ctx.stub.splitCompositeKey(res.value.key);
      const rec = await this._get(ctx, this._key(ctx, 'document', attributes[2]));
      if (rec) results.push(rec);
    }
    await it.close();
    return JSON.stringify(results);
  }

  // ---- Merkle batch roots (PlatformMSP; one transaction commits many donation proofs) ----

  async RegisterMerkleRoot(ctx, batchId, root, leafCount, metadataJson) {
    requireRefId('batchId', batchId);
    requireHex64('root', root);
    const n = Number(leafCount);
    if (!Number.isInteger(n) || n < 1 || n > 1_000_000) throw new Error('leafCount must be a positive integer');
    const metadata = parseMetadata(metadataJson);
    const key = this._key(ctx, 'merkle', batchId);
    const existing = await this._get(ctx, key);
    if (existing) {
      if (existing.payloadHash === root) return JSON.stringify(existing);
      throw new Error(`Batch ${batchId} already has a different root on the ledger`);
    }
    const record = this._record(ctx, { recordType: 'merkle_root', refId: batchId, payloadHash: root, metadata: { ...metadata, leafCount: n } });
    await this._put(ctx, key, record);
    ctx.stub.setEvent('MerkleRootRegistered', Buffer.from(JSON.stringify({ batchId, root, txId: record.txId })));
    return JSON.stringify(record);
  }

  async ReadMerkleRoot(ctx, batchId) {
    const record = await this._get(ctx, this._key(ctx, 'merkle', batchId));
    if (!record) throw new Error(`Batch ${batchId} is not on the ledger`);
    return JSON.stringify(record);
  }

  // ---- Audit-log head anchors (AuditorMSP) ----
  // The off-chain audit_log is a hash chain; anchoring its head hash at sequence N makes every entry
  // up to N externally tamper-evident. A *stream* is one audit chain (its genesis entry hash), so a
  // reset database starts a new, visible stream instead of silently overwriting the old one.
  // Within a stream, seq may never go backwards (rollback) and a seq may never get a second hash (fork).
  //   fundtrace:audit:<stream>:<seq 20-digit>  -> record
  //   fundtrace:audit~latest:<stream>          -> copy of the newest record

  async AnchorAuditHead(ctx, streamId, seq, headHash, metadataJson) {
    requireHex64('streamId', streamId);
    requireHex64('headHash', headHash);
    const n = Number(seq);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error('seq must be a positive integer');
    const metadata = parseMetadata(metadataJson);
    const latestKey = this._key(ctx, 'audit~latest', streamId);
    const latest = await this._get(ctx, latestKey);
    if (latest) {
      const lastSeq = latest.metadata.seq;
      if (n < lastSeq) throw new Error(`Audit rollback rejected: stream already anchored at seq ${lastSeq}`);
      if (n === lastSeq) {
        if (latest.payloadHash === headHash) return JSON.stringify(latest);
        throw new Error(`Audit fork rejected: seq ${n} is already anchored with a different head hash`);
      }
    }
    const record = this._record(ctx, {
      recordType: 'audit_head',
      refId: `${streamId}:${n}`,
      payloadHash: headHash,
      metadata: { ...metadata, streamId, seq: n, previousSeq: latest ? latest.metadata.seq : 0 },
    });
    await this._put(ctx, this._key(ctx, 'audit', streamId, String(n).padStart(20, '0')), record);
    await this._put(ctx, latestKey, record);
    ctx.stub.setEvent('AuditHeadAnchored', Buffer.from(JSON.stringify({ streamId, seq: n, txId: record.txId })));
    return JSON.stringify(record);
  }

  async ReadAuditAnchor(ctx, streamId, seq) {
    requireHex64('streamId', streamId);
    const n = Number(seq);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error('seq must be a positive integer');
    const record = await this._get(ctx, this._key(ctx, 'audit', streamId, String(n).padStart(20, '0')));
    if (!record) throw new Error(`No audit anchor for stream ${streamId.slice(0, 12)}… at seq ${n}`);
    return JSON.stringify(record);
  }

  async GetLatestAuditAnchor(ctx, streamId) {
    requireHex64('streamId', streamId);
    const record = await this._get(ctx, this._key(ctx, 'audit~latest', streamId));
    return JSON.stringify(record); // null when the stream has never been anchored
  }

  async GetAuditStreams(ctx) {
    const results = [];
    const it = await ctx.stub.getStateByPartialCompositeKey('fundtrace', ['audit~latest']);
    for (let res = await it.next(); !res.done; res = await it.next()) {
      results.push(JSON.parse(res.value.value.toString()));
    }
    await it.close();
    return JSON.stringify(results);
  }

  // ---- Milestones, fund transfers, completion (Phase 7) ----
  // The ledger enforces the workflow ACROSS organizations:
  //   Platform registers submission n of a milestone  ->  only then may Verification decide on it
  //   Verification approves the milestone             ->  only then may Platform record a fund transfer
  // Every campaign-linked record is also indexed under campaign~event for GetCampaignTimeline.
  //   fundtrace:milestone_sub:<milestoneId>:<n>     submission n (n = 1, 2, … on resubmission)
  //   fundtrace:milestone_dec:<milestoneId>:<n>     decision on submission n
  //   fundtrace:milestone~approved:<milestoneId>    pointer to the approving decision (at most one)
  //   fundtrace:transfer:<releaseId>                fund transfer reference
  //   fundtrace:milestone~transfer:<milestoneId>    pointer to the transfer (at most one per milestone)
  //   fundtrace:completion:<campaignId>             campaign completion

  async _index(ctx, campaignId, recordType, refId) {
    await ctx.stub.putState(this._key(ctx, 'campaign~event', campaignId, recordType, refId), Buffer.from([0]));
  }

  _submissionNo(n) {
    const k = Number(n);
    if (!Number.isInteger(k) || k < 1 || k > 1000) throw new Error('submission must be an integer 1-1000');
    return String(k).padStart(4, '0');
  }

  async RegisterMilestoneSubmission(ctx, milestoneId, campaignId, submission, payloadHash, metadataJson) {
    requireRefId('milestoneId', milestoneId);
    requireRefId('campaignId', campaignId);
    requireHex64('payloadHash', payloadHash);
    const n = this._submissionNo(submission);
    const metadata = parseMetadata(metadataJson);
    const key = this._key(ctx, 'milestone_sub', milestoneId, n);
    const existing = await this._get(ctx, key);
    if (existing) {
      if (existing.payloadHash === payloadHash) return JSON.stringify(existing);
      throw new Error(`Submission ${Number(n)} of milestone ${milestoneId} is already registered with a different hash`);
    }
    if (await this._get(ctx, this._key(ctx, 'milestone~approved', milestoneId))) {
      throw new Error(`Milestone ${milestoneId} is already approved; no further submissions`);
    }
    const refId = `${milestoneId}:${Number(n)}`;
    const record = this._record(ctx, { recordType: 'milestone_submitted', refId, payloadHash, metadata: { ...metadata, milestoneId, campaignId, submission: Number(n) } });
    await this._put(ctx, key, record);
    await this._index(ctx, campaignId, 'milestone_submitted', refId);
    ctx.stub.setEvent('MilestoneSubmitted', Buffer.from(JSON.stringify({ milestoneId, campaignId, submission: Number(n), txId: record.txId })));
    return JSON.stringify(record);
  }

  async RecordMilestoneDecision(ctx, milestoneId, campaignId, submission, decision, payloadHash, metadataJson) {
    requireRefId('milestoneId', milestoneId);
    requireRefId('campaignId', campaignId);
    requireHex64('payloadHash', payloadHash);
    if (!['approved', 'rejected'].includes(decision)) throw new Error("decision must be 'approved' or 'rejected'");
    const n = this._submissionNo(submission);
    const metadata = parseMetadata(metadataJson);
    const sub = await this._get(ctx, this._key(ctx, 'milestone_sub', milestoneId, n));
    if (!sub) throw new Error(`Submission ${Number(n)} of milestone ${milestoneId} is not on the ledger; nothing to decide`);
    if (sub.metadata.campaignId !== campaignId) throw new Error('campaignId does not match the registered submission');
    const key = this._key(ctx, 'milestone_dec', milestoneId, n);
    const existing = await this._get(ctx, key);
    if (existing) {
      if (existing.payloadHash === payloadHash && existing.metadata.decision === decision) return JSON.stringify(existing);
      throw new Error(`Submission ${Number(n)} of milestone ${milestoneId} already has a decision`);
    }
    const approvedKey = this._key(ctx, 'milestone~approved', milestoneId);
    if (await this._get(ctx, approvedKey)) throw new Error(`Milestone ${milestoneId} is already approved`);
    const refId = `${milestoneId}:${Number(n)}`;
    const recordType = decision === 'approved' ? 'milestone_approved' : 'milestone_rejected';
    const record = this._record(ctx, {
      recordType, refId, payloadHash,
      metadata: { ...metadata, milestoneId, campaignId, submission: Number(n), decision, submissionHash: sub.payloadHash },
    });
    await this._put(ctx, key, record);
    if (decision === 'approved') await this._put(ctx, approvedKey, record);
    await this._index(ctx, campaignId, recordType, refId);
    ctx.stub.setEvent('MilestoneDecided', Buffer.from(JSON.stringify({ milestoneId, decision, txId: record.txId })));
    return JSON.stringify(record);
  }

  async RecordFundTransfer(ctx, releaseId, milestoneId, campaignId, payloadHash, metadataJson) {
    requireRefId('releaseId', releaseId);
    requireRefId('milestoneId', milestoneId);
    requireRefId('campaignId', campaignId);
    requireHex64('payloadHash', payloadHash);
    const metadata = parseMetadata(metadataJson);
    const amount = Number(metadata.amountPaise);
    if (!Number.isSafeInteger(amount) || amount < 1) throw new Error('metadata.amountPaise must be a positive integer');
    const key = this._key(ctx, 'transfer', releaseId);
    const existing = await this._get(ctx, key);
    if (existing) {
      if (existing.payloadHash === payloadHash) return JSON.stringify(existing);
      throw new Error(`Transfer ${releaseId} is already recorded with a different hash`);
    }
    const approval = await this._get(ctx, this._key(ctx, 'milestone~approved', milestoneId));
    if (!approval) throw new Error(`Milestone ${milestoneId} has no approval on the ledger; a transfer cannot be recorded`);
    if (approval.metadata.campaignId !== campaignId) throw new Error('campaignId does not match the approved milestone');
    const perMilestone = this._key(ctx, 'milestone~transfer', milestoneId);
    if (await this._get(ctx, perMilestone)) throw new Error(`Milestone ${milestoneId} already has a recorded transfer`);
    const record = this._record(ctx, {
      recordType: 'fund_transfer_ref', refId: releaseId, payloadHash,
      metadata: { ...metadata, amountPaise: amount, milestoneId, campaignId, approvalTxId: approval.txId },
    });
    await this._put(ctx, key, record);
    await this._put(ctx, perMilestone, record);
    await this._index(ctx, campaignId, 'fund_transfer_ref', releaseId);
    ctx.stub.setEvent('FundTransferRecorded', Buffer.from(JSON.stringify({ releaseId, milestoneId, amountPaise: amount, txId: record.txId })));
    return JSON.stringify(record);
  }

  async RecordCampaignCompletion(ctx, campaignId, payloadHash, metadataJson) {
    requireRefId('campaignId', campaignId);
    requireHex64('payloadHash', payloadHash);
    const metadata = parseMetadata(metadataJson);
    if (!(await this._get(ctx, this._key(ctx, 'campaign', campaignId)))) {
      throw new Error(`Campaign ${campaignId} was never registered (approved) on the ledger`);
    }
    const key = this._key(ctx, 'completion', campaignId);
    const existing = await this._get(ctx, key);
    if (existing) {
      if (existing.payloadHash === payloadHash) return JSON.stringify(existing);
      throw new Error(`Campaign ${campaignId} is already recorded as completed`);
    }
    const record = this._record(ctx, { recordType: 'campaign_completed', refId: campaignId, payloadHash, metadata: { ...metadata, campaignId } });
    await this._put(ctx, key, record);
    await this._index(ctx, campaignId, 'campaign_completed', campaignId);
    ctx.stub.setEvent('CampaignCompleted', Buffer.from(JSON.stringify({ campaignId, txId: record.txId })));
    return JSON.stringify(record);
  }

  async _readOr404(ctx, key, what) {
    const record = await this._get(ctx, key);
    if (!record) throw new Error(`${what} is not on the ledger`);
    return JSON.stringify(record);
  }
  async ReadMilestoneSubmission(ctx, milestoneId, submission) {
    return this._readOr404(ctx, this._key(ctx, 'milestone_sub', milestoneId, this._submissionNo(submission)), `Submission ${submission} of milestone ${milestoneId}`);
  }
  async ReadMilestoneDecision(ctx, milestoneId, submission) {
    return this._readOr404(ctx, this._key(ctx, 'milestone_dec', milestoneId, this._submissionNo(submission)), `Decision on submission ${submission} of milestone ${milestoneId}`);
  }
  async ReadFundTransfer(ctx, releaseId) {
    return this._readOr404(ctx, this._key(ctx, 'transfer', releaseId), `Transfer ${releaseId}`);
  }
  async ReadCampaignCompletion(ctx, campaignId) {
    return this._readOr404(ctx, this._key(ctx, 'completion', campaignId), `Completion of campaign ${campaignId}`);
  }

  /** Every ledger record linked to a campaign (approval, milestones, transfers, completion), oldest first. */
  async GetCampaignTimeline(ctx, campaignId) {
    requireRefId('campaignId', campaignId);
    const KEY_OF = {
      milestone_submitted: (ref) => this._key(ctx, 'milestone_sub', ref.split(':')[0], this._submissionNo(ref.split(':')[1])),
      milestone_approved: (ref) => this._key(ctx, 'milestone_dec', ref.split(':')[0], this._submissionNo(ref.split(':')[1])),
      milestone_rejected: (ref) => this._key(ctx, 'milestone_dec', ref.split(':')[0], this._submissionNo(ref.split(':')[1])),
      fund_transfer_ref: (ref) => this._key(ctx, 'transfer', ref),
      campaign_completed: (ref) => this._key(ctx, 'completion', ref),
    };
    const results = [];
    const approval = await this._get(ctx, this._key(ctx, 'campaign', campaignId));
    if (approval) results.push(approval);
    const it = await ctx.stub.getStateByPartialCompositeKey('fundtrace', ['campaign~event', campaignId]);
    for (let res = await it.next(); !res.done; res = await it.next()) {
      const { attributes } = ctx.stub.splitCompositeKey(res.value.key);
      const keyOf = KEY_OF[attributes[2]];
      const rec = keyOf ? await this._get(ctx, keyOf(attributes[3])) : null;
      if (rec) results.push(rec);
    }
    await it.close();
    results.sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
    return JSON.stringify(results);
  }

  // ---- Explorer / transparency support ----

  async GetAllCommitments(ctx) {
    const results = [];
    const iterator = await ctx.stub.getStateByPartialCompositeKey('fundtrace', []);
    for (let res = await iterator.next(); !res.done; res = await iterator.next()) {
      const { attributes } = ctx.stub.splitCompositeKey(res.value.key);
      if (['audit~latest', 'milestone~approved', 'milestone~transfer'].includes(attributes[0])) continue; // pointer copies
      try {
        const rec = JSON.parse(res.value.value.toString());
        if (rec && rec.docType === 'commitment') results.push(rec);
      } catch { /* index entries are not JSON */ }
    }
    await iterator.close();
    return JSON.stringify(results);
  }

  /** The role-bound access policy this chaincode enforces (public, for explorers and auditors). */
  async GetAccessPolicy() {
    return JSON.stringify(describePolicy());
  }

  /** Which organization / role the ledger sees for the caller. */
  async WhoAmI(ctx) {
    return JSON.stringify({ mspId: ctx.clientIdentity.getMSPID(), role: callerRole(ctx) });
  }
}

module.exports = FundTraceContract;
