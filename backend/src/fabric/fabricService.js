// High-level Fabric operations for FundTrace.
//
// Role-bound organizations (Phase 5): every write is signed by the identity of the organization
// that owns that kind of fact, and the chaincode rejects any other org (see chaincode/fundtrace/lib/access.js):
//   VerificationMSP -> campaign approval commitments
//   PlatformMSP     -> donation proofs, evidence-document hashes, Merkle batch roots
//   AuditorMSP      -> audit-log head anchors
// Reads go through the Platform identity (any member org may read).
//
// Connections are created lazily per org and cached; on any error that org's connection is reset so
// the next call reconnects. All methods throw on failure — callers decide how to react (e.g. an approval
// still succeeds in the DB even if anchoring fails: blockchain downtime tolerance).
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { newGateway, ORGS } from './gateway.js';

/** Which organization signs each chaincode transaction. Mirrors the chaincode's access policy. */
export const TX_ORG = Object.freeze({
  RegisterCampaign: 'verification',
  RegisterDonationProof: 'platform',
  RegisterDocumentHash: 'platform',
  RegisterMerkleRoot: 'platform',
  AnchorAuditHead: 'auditor',
  RegisterMilestoneSubmission: 'platform',
  RecordMilestoneDecision: 'verification',
  RecordFundTransfer: 'platform',
  RecordCampaignCompletion: 'platform',
});
const READ_ORG = 'platform';

const cached = new Map(); // org -> { gateway, client, network, contract }

export function isEnabled() {
  return config.fabric.enabled;
}

function connection(org) {
  const hit = cached.get(org);
  if (hit) return hit;
  const { gateway, client, mspId } = newGateway(org);
  const network = gateway.getNetwork(config.fabric.channel);
  const conn = { gateway, client, network, contract: network.getContract(config.fabric.chaincode) };
  cached.set(org, conn);
  logger.info(`Fabric gateway connected as ${mspId}: channel=${config.fabric.channel} chaincode=${config.fabric.chaincode}`);
  return conn;
}
const getContract = (org) => connection(org).contract;

export function reset(org) {
  for (const o of org ? [org] : ORGS) {
    const c = cached.get(o);
    if (!c) continue;
    try { c.gateway.close(); } catch { /* ignore */ }
    try { c.client.close(); } catch { /* ignore */ }
    cached.delete(o);
  }
}

/** Submit any mapped write by name (used by the background retry worker with stored args). */
export async function submitNamed(fn, args) {
  return submit(fn, args.map(String));
}

async function submit(fn, args) {
  const org = TX_ORG[fn];
  if (!org) throw new Error(`No organization is mapped to submit ${fn}`);
  const contract = getContract(org);
  try {
    const commit = await contract.submitAsync(fn, { arguments: args });
    const txId = commit.getTransactionId();
    const status = await commit.getStatus();
    if (!status.successful) throw new Error(`Transaction ${txId} was not committed (code ${status.code})`);
    return { txId, blockNumber: Number(status.blockNumber), org: config.fabric.orgs[org].mspId };
  } catch (e) {
    reset(org);
    throw e;
  }
}

async function evaluate(fn, args) {
  const contract = getContract(READ_ORG);
  try {
    const bytes = await contract.evaluateTransaction(fn, ...args);
    return JSON.parse(Buffer.from(bytes).toString());
  } catch (e) {
    reset(READ_ORG);
    throw e;
  }
}

const meta = (m) => JSON.stringify(m || {});

// ---- campaigns (VerificationMSP) ----
export const registerCampaign = (campaignId, payloadHash, metadata) =>
  submit('RegisterCampaign', [campaignId, payloadHash, meta(metadata)]);
export const readCampaign = (campaignId) => evaluate('ReadCampaign', [campaignId]);

// ---- donations, documents, Merkle roots (PlatformMSP) ----
export const registerDonationProof = (donationId, campaignId, payloadHash, metadata) =>
  submit('RegisterDonationProof', [donationId, campaignId, payloadHash, meta(metadata)]);
export const readDonationProof = (donationId) => evaluate('ReadDonationProof', [donationId]);

export const registerDocumentHash = (docId, campaignId, sha256, metadata) =>
  submit('RegisterDocumentHash', [docId, campaignId, sha256, meta(metadata)]);
export const readDocumentHash = (docId) => evaluate('ReadDocumentHash', [docId]);
export const findDocumentsByHash = (sha256) => evaluate('FindDocumentsByHash', [sha256]);

export const registerMerkleRoot = (batchId, root, leafCount, metadata) =>
  submit('RegisterMerkleRoot', [batchId, root, String(leafCount), meta(metadata)]);
export const readMerkleRoot = (batchId) => evaluate('ReadMerkleRoot', [batchId]);

// ---- audit-log head anchors (AuditorMSP) ----
export const anchorAuditHead = (streamId, seq, headHash, metadata) =>
  submit('AnchorAuditHead', [streamId, String(seq), headHash, meta(metadata)]);
export const readAuditAnchor = (streamId, seq) => evaluate('ReadAuditAnchor', [streamId, String(seq)]);
export const getLatestAuditAnchor = (streamId) => evaluate('GetLatestAuditAnchor', [streamId]);
export const getAuditStreams = () => evaluate('GetAuditStreams', []);

// ---- milestones, fund transfers, completion (Phase 7) ----
export const registerMilestoneSubmission = (milestoneId, campaignId, submission, payloadHash, metadata) =>
  submit('RegisterMilestoneSubmission', [milestoneId, campaignId, String(submission), payloadHash, meta(metadata)]);
export const recordMilestoneDecision = (milestoneId, campaignId, submission, decision, payloadHash, metadata) =>
  submit('RecordMilestoneDecision', [milestoneId, campaignId, String(submission), decision, payloadHash, meta(metadata)]);
export const recordFundTransfer = (releaseId, milestoneId, campaignId, payloadHash, metadata) =>
  submit('RecordFundTransfer', [releaseId, milestoneId, campaignId, payloadHash, meta(metadata)]);
export const recordCampaignCompletion = (campaignId, payloadHash, metadata) =>
  submit('RecordCampaignCompletion', [campaignId, payloadHash, meta(metadata)]);
export const readMilestoneSubmission = (milestoneId, n) => evaluate('ReadMilestoneSubmission', [milestoneId, String(n)]);
export const readMilestoneDecision = (milestoneId, n) => evaluate('ReadMilestoneDecision', [milestoneId, String(n)]);
export const readFundTransfer = (releaseId) => evaluate('ReadFundTransfer', [releaseId]);
export const getCampaignTimeline = (campaignId) => evaluate('GetCampaignTimeline', [campaignId]);

// ---- transparency ----
export const getAccessPolicy = () => evaluate('GetAccessPolicy', []);

/** Health probe for one organization: WhoAmI through that org's own peer/gateway. */
export async function pingOrg(org) {
  const started = Date.now();
  try {
    const bytes = await getContract(org).evaluateTransaction('WhoAmI');
    return { ok: true, mspId: JSON.parse(Buffer.from(bytes).toString()).mspId, latencyMs: Date.now() - started };
  } catch (e) {
    reset(org);
    return { ok: false, error: String(e.details?.[0]?.message || e.message).slice(0, 200), latencyMs: Date.now() - started };
  }
}

/** Raw query to the peer's system ledger chaincode (qscc) — blocks + chain info for the explorer. */
export async function qscc(fn, ...args) {
  try {
    const bytes = await connection(READ_ORG).network.getContract('qscc').evaluateTransaction(fn, config.fabric.channel, ...args.map(String));
    return Buffer.from(bytes);
  } catch (e) {
    reset(READ_ORG);
    throw e;
  }
}
