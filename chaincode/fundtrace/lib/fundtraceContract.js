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
