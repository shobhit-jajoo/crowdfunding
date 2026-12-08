'use strict';

const { Contract } = require('fabric-contract-api');

/**
 * FundTraceContract anchors tamper-evident commitments for key events.
 * It stores ONLY a payload hash + minimal, non-sensitive metadata — never PII,
 * documents, bank details or keys. Off-chain PostgreSQL rows link to these records by id.
 *
 * Keys are namespaced by type, e.g. "campaign:<uuid>".
 */
class FundTraceContract extends Contract {
  _key(ctx, type, id) {
    return ctx.stub.createCompositeKey('fundtrace', [type, id]);
  }

  async _get(ctx, key) {
    const bytes = await ctx.stub.getState(key);
    return bytes && bytes.length ? JSON.parse(bytes.toString()) : null;
  }

  _record(ctx, { recordType, refId, payloadHash, metadata }) {
    return {
      docType: 'commitment',
      recordType,
      refId,
      payloadHash,
      metadata: metadata || {},
      txId: ctx.stub.getTxID(),
      timestamp: new Date(ctx.stub.getTxTimestamp().seconds.low * 1000).toISOString(),
    };
  }

  // ---- Campaign commitments ----

  async RegisterCampaign(ctx, campaignId, payloadHash, metadataJson) {
    if (!campaignId || !payloadHash) throw new Error('campaignId and payloadHash are required');
    const key = this._key(ctx, 'campaign', campaignId);
    const existing = await this._get(ctx, key);
    if (existing) {
      // Idempotent on identical commitments (safe to retry); reject conflicting re-registration.
      if (existing.payloadHash === payloadHash) return JSON.stringify(existing);
      throw new Error(`Campaign ${campaignId} is already registered with a different commitment`);
    }
    let metadata = {};
    if (metadataJson) {
      try { metadata = JSON.parse(metadataJson); } catch { throw new Error('metadata must be valid JSON'); }
    }
    const record = this._record(ctx, { recordType: 'campaign_registered', refId: campaignId, payloadHash, metadata });
    await ctx.stub.putState(key, Buffer.from(JSON.stringify(record)));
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

  // ---- Donation proofs ----
  // Primary key  fundtrace:donation:<donationId>  -> commitment record
  // Index key    fundtrace:campaign~donation:<campaignId>:<donationId> -> 0x00 (lets us list per campaign)

  async RegisterDonationProof(ctx, donationId, campaignId, payloadHash, metadataJson) {
    if (!donationId || !campaignId || !payloadHash) throw new Error('donationId, campaignId and payloadHash are required');
    if (!/^[0-9a-f]{64}$/.test(payloadHash)) throw new Error('payloadHash must be a lowercase hex SHA-256');
    const key = this._key(ctx, 'donation', donationId);
    const existing = await this._get(ctx, key);
    if (existing) {
      if (existing.payloadHash === payloadHash && existing.metadata.campaignId === campaignId) return JSON.stringify(existing);
      throw new Error(`Donation ${donationId} already has a different proof on the ledger`);
    }
    let metadata = {};
    if (metadataJson) {
      try { metadata = JSON.parse(metadataJson); } catch { throw new Error('metadata must be valid JSON'); }
    }
    const record = this._record(ctx, {
      recordType: 'donation_proof',
      refId: donationId,
      payloadHash,
      metadata: { ...metadata, campaignId },
    });
    await ctx.stub.putState(key, Buffer.from(JSON.stringify(record)));
    await ctx.stub.putState(ctx.stub.createCompositeKey('fundtrace', ['campaign~donation', campaignId, donationId]), Buffer.from([0]));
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

  // ---- Document integrity (SHA-256 of the ORIGINAL file; the file itself never touches the chain) ----
  // Primary key  fundtrace:document:<docId>          -> commitment record
  // Index key    fundtrace:hash~doc:<sha256>:<docId> -> 0x00 (lets anyone look a file up by its hash)

  async RegisterDocumentHash(ctx, docId, campaignId, sha256, metadataJson) {
    if (!docId || !campaignId || !sha256) throw new Error('docId, campaignId and sha256 are required');
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('sha256 must be a lowercase hex SHA-256');
    const key = this._key(ctx, 'document', docId);
    const existing = await this._get(ctx, key);
    if (existing) {
      if (existing.payloadHash === sha256 && existing.metadata.campaignId === campaignId) return JSON.stringify(existing);
      throw new Error(`Document ${docId} already has a different hash on the ledger`);
    }
    let metadata = {};
    if (metadataJson) {
      try { metadata = JSON.parse(metadataJson); } catch { throw new Error('metadata must be valid JSON'); }
    }
    const record = this._record(ctx, { recordType: 'document_hash', refId: docId, payloadHash: sha256, metadata: { ...metadata, campaignId } });
    await ctx.stub.putState(key, Buffer.from(JSON.stringify(record)));
    await ctx.stub.putState(ctx.stub.createCompositeKey('fundtrace', ['hash~doc', sha256, docId]), Buffer.from([0]));
    ctx.stub.setEvent('DocumentHashRegistered', Buffer.from(JSON.stringify({ docId, campaignId, txId: record.txId })));
    return JSON.stringify(record);
  }

  async ReadDocumentHash(ctx, docId) {
    const record = await this._get(ctx, this._key(ctx, 'document', docId));
    if (!record) throw new Error(`Document ${docId} is not on the ledger`);
    return JSON.stringify(record);
  }

  async FindDocumentsByHash(ctx, sha256) {
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('sha256 must be a lowercase hex SHA-256');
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

  // ---- Merkle batch roots (one transaction commits many donation proofs) ----

  async RegisterMerkleRoot(ctx, batchId, root, leafCount, metadataJson) {
    if (!batchId || !root) throw new Error('batchId and root are required');
    if (!/^[0-9a-f]{64}$/.test(root)) throw new Error('root must be a lowercase hex SHA-256');
    const n = Number(leafCount);
    if (!Number.isInteger(n) || n < 1) throw new Error('leafCount must be a positive integer');
    const key = this._key(ctx, 'merkle', batchId);
    const existing = await this._get(ctx, key);
    if (existing) {
      if (existing.payloadHash === root) return JSON.stringify(existing);
      throw new Error(`Batch ${batchId} already has a different root on the ledger`);
    }
    let metadata = {};
    if (metadataJson) {
      try { metadata = JSON.parse(metadataJson); } catch { throw new Error('metadata must be valid JSON'); }
    }
    const record = this._record(ctx, { recordType: 'merkle_root', refId: batchId, payloadHash: root, metadata: { ...metadata, leafCount: n } });
    await ctx.stub.putState(key, Buffer.from(JSON.stringify(record)));
    ctx.stub.setEvent('MerkleRootRegistered', Buffer.from(JSON.stringify({ batchId, root, txId: record.txId })));
    return JSON.stringify(record);
  }

  async ReadMerkleRoot(ctx, batchId) {
    const record = await this._get(ctx, this._key(ctx, 'merkle', batchId));
    if (!record) throw new Error(`Batch ${batchId} is not on the ledger`);
    return JSON.stringify(record);
  }

  // ---- Explorer support: list all commitments ----

  async GetAllCommitments(ctx) {
    const results = [];
    const iterator = await ctx.stub.getStateByPartialCompositeKey('fundtrace', []);
    for (let res = await iterator.next(); !res.done; res = await iterator.next()) {
      try { results.push(JSON.parse(res.value.value.toString())); } catch { /* skip */ }
    }
    await iterator.close();
    return JSON.stringify(results);
  }
}

module.exports = FundTraceContract;
