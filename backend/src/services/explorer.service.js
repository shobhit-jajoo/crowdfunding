// Ledger explorer (Phase 7): reads REAL blocks from the Fabric peer (system chaincode qscc), decodes
// them, and independently re-verifies the hash chain:
//   header hash  = SHA-256( DER( SEQUENCE { INTEGER number, OCTET STRING previousHash, OCTET STRING dataHash } ) )
//   data hash    = SHA-256( concatenation of the block's transaction envelopes )
// exactly as Fabric computes them (protoutil.BlockHeaderHash / ComputeBlockDataHash). A block "links" when
// its previous_hash equals the recomputed header hash of the block before it.
//
// Only non-sensitive facts are returned: tx ids, timestamps, the chaincode function name, which
// organizations submitted and endorsed it, validation result, and which FundTrace record it proves.
// Transaction arguments are NOT exposed.
import { createHash } from 'node:crypto';
import protos from '@hyperledger/fabric-protos';
import { query } from '../db/pool.js';
import { config } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../utils/logger.js';
import * as fabric from '../fabric/fabricService.js';

const { common, peer, msp } = protos;
const sha256 = (buf) => createHash('sha256').update(buf).digest();
const hex = (u8) => Buffer.from(u8 || []).toString('hex');

const HEADER_TYPE = Object.fromEntries(Object.entries(common.HeaderType).map(([k, v]) => [v, k]));
const VALIDATION = Object.fromEntries(Object.entries(peer.TxValidationCode).map(([k, v]) => [v, k]));

// ---------------------------------------------------------------- DER encoding (minimal, for the header)
function derLength(n) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const derTlv = (tag, body) => Buffer.concat([Buffer.from([tag]), derLength(body.length), body]);
function derInteger(n) {
  let v = BigInt(n);
  const bytes = [];
  do { bytes.unshift(Number(v & 0xffn)); v >>= 8n; } while (v > 0n);
  if (bytes[0] & 0x80) bytes.unshift(0); // keep it non-negative
  return derTlv(0x02, Buffer.from(bytes));
}
export function blockHeaderHash(number, previousHash, dataHash) {
  const der = derTlv(0x30, Buffer.concat([derInteger(number), derTlv(0x04, Buffer.from(previousHash)), derTlv(0x04, Buffer.from(dataHash))]));
  return sha256(der).toString('hex');
}

// ---------------------------------------------------------------- decoding
function identityMsp(bytes) {
  try { return msp.SerializedIdentity.deserializeBinary(bytes).getMspid(); } catch { return null; }
}

function decodeTx(envBytes, validationCode) {
  const env = common.Envelope.deserializeBinary(envBytes);
  const payload = common.Payload.deserializeBinary(env.getPayload_asU8());
  const header = payload.getHeader();
  const ch = common.ChannelHeader.deserializeBinary(header.getChannelHeader_asU8());
  const sig = common.SignatureHeader.deserializeBinary(header.getSignatureHeader_asU8());
  const ts = ch.getTimestamp();
  const tx = {
    tx_id: ch.getTxId() || null,
    type: HEADER_TYPE[ch.getType()] || String(ch.getType()),
    timestamp: ts ? new Date(ts.getSeconds() * 1000 + Math.floor(ts.getNanos() / 1e6)).toISOString() : null,
    submitter_msp: identityMsp(sig.getCreator_asU8()),
    validation: VALIDATION[validationCode] ?? String(validationCode),
    valid: validationCode === 0,
    chaincode: null,
    function: null,
    endorsed_by: [],
  };
  if (ch.getType() === common.HeaderType.ENDORSER_TRANSACTION) {
    try {
      const action = peer.Transaction.deserializeBinary(payload.getData_asU8()).getActionsList()[0];
      const cap = peer.ChaincodeActionPayload.deserializeBinary(action.getPayload_asU8());
      const cpp = peer.ChaincodeProposalPayload.deserializeBinary(cap.getChaincodeProposalPayload_asU8());
      const spec = peer.ChaincodeInvocationSpec.deserializeBinary(cpp.getInput_asU8()).getChaincodeSpec();
      tx.chaincode = spec.getChaincodeId()?.getName() || null;
      const fn = Buffer.from(spec.getInput().getArgsList_asU8()[0] || []).toString();
      tx.function = fn.includes(':') ? fn.slice(fn.lastIndexOf(':') + 1) : fn;
      tx.endorsed_by = [...new Set(cap.getAction().getEndorsementsList().map((e) => identityMsp(e.getEndorser_asU8())).filter(Boolean))].sort();
    } catch { /* non-standard payload: leave function unknown */ }
  }
  return tx;
}

export function decodeBlock(bytes) {
  const block = common.Block.deserializeBinary(bytes);
  const h = block.getHeader();
  const number = Number(h.getNumber());
  const previous = h.getPreviousHash_asU8();
  const dataHash = h.getDataHash_asU8();
  const envelopes = block.getData().getDataList_asU8();
  const filter = block.getMetadata()?.getMetadataList_asU8()[common.BlockMetadataIndex.TRANSACTIONS_FILTER] || new Uint8Array();
  const recomputedData = sha256(Buffer.concat(envelopes.map((e) => Buffer.from(e)))).toString('hex');
  return {
    number,
    hash: blockHeaderHash(number, previous, dataHash),
    previous_hash: hex(previous),
    data_hash: hex(dataHash),
    data_hash_valid: recomputedData === hex(dataHash),
    tx_count: envelopes.length,
    transactions: envelopes.map((e, i) => decodeTx(e, filter[i] ?? 0)),
  };
}

// ---------------------------------------------------------------- ledger access (+ cache: blocks are immutable)
const cache = new Map();
const CACHE_MAX = 300;

function requireEnabled() {
  if (!fabric.isEnabled()) throw new ApiError(503, 'The ledger explorer is offline: this server is not connected to the Fabric network');
}

async function getBlock(number) {
  if (cache.has(number)) return cache.get(number);
  let decoded;
  try {
    decoded = decodeBlock(await fabric.qscc('GetBlockByNumber', number));
  } catch (e) {
    logger.warn(`explorer: block ${number}: ${e.message}`);
    throw new ApiError(502, `Could not read block ${number} from the ledger`);
  }
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(number, decoded);
  return decoded;
}

export async function chainInfo() {
  requireEnabled();
  const info = common.BlockchainInfo.deserializeBinary(await fabric.qscc('GetChainInfo'));
  return { height: Number(info.getHeight()), current_block_hash: hex(info.getCurrentblockhash_asU8()), previous_block_hash: hex(info.getPreviousblockhash_asU8()) };
}

/** Attach the FundTrace record each transaction proves (public facts only). */
async function linkRecords(txIds) {
  if (!txIds.length) return new Map();
  const { rows } = await query(
    `SELECT b.fabric_tx_id AS tx_id, b.record_type::text AS kind, b.campaign_id, b.milestone_id,
            CASE WHEN c.status IN ('active','approved','completed') THEN c.title END AS campaign_title
       FROM blockchain_records b LEFT JOIN campaigns c ON c.id = b.campaign_id
      WHERE b.fabric_tx_id = ANY($1)
     UNION ALL
     SELECT fabric_tx_id, 'merkle_root', NULL, NULL, NULL FROM merkle_batches WHERE fabric_tx_id = ANY($1)
     UNION ALL
     SELECT fabric_tx_id, 'audit_head', NULL, NULL, NULL FROM audit_anchors WHERE fabric_tx_id = ANY($1)`,
    [txIds],
  );
  return new Map(rows.map((r) => [r.tx_id, {
    kind: r.kind,
    campaign_id: r.campaign_title ? r.campaign_id : null, // drafts/rejected campaigns are not revealed
    campaign_title: r.campaign_title,
    milestone_id: r.campaign_title ? r.milestone_id : null,
  }]));
}

async function withLinks(block) {
  const links = await linkRecords(block.transactions.map((t) => t.tx_id).filter(Boolean));
  return { ...block, transactions: block.transactions.map((t) => ({ ...t, fundtrace: links.get(t.tx_id) || null })) };
}

export async function summary() {
  requireEnabled();
  const info = await chainInfo();
  const top = await getBlock(info.height - 1);
  return {
    channel: config.fabric.channel,
    chaincode: config.fabric.chaincode,
    height: info.height,
    current_block_hash: info.current_block_hash,
    head_hash_matches: top.hash === info.current_block_hash, // our recomputation agrees with the peer
    organizations: Object.values(config.fabric.orgs).map((o) => o.mspId),
    endorsement_policy: "OutOf(2, 'PlatformMSP.peer', 'VerificationMSP.peer', 'AuditorMSP.peer')",
    access_policy: await fabric.getAccessPolicy().catch(() => null),
  };
}

/** Newest-first page of blocks, each with its link to the previous block re-verified. */
export async function listBlocks({ before, limit = 10 }) {
  requireEnabled();
  const { height } = await chainInfo();
  const top = Math.min(before ?? height, height) - 1;
  const bottom = Math.max(0, top - limit + 1);
  const numbers = [];
  for (let n = top; n >= bottom; n--) numbers.push(n);
  const blocks = [];
  for (const n of numbers) blocks.push(await getBlock(n));
  const below = bottom > 0 ? await getBlock(bottom - 1) : null;
  const out = blocks.map((b, i) => {
    const prev = blocks[i + 1] || below;
    const { transactions, ...rest } = b;
    return {
      ...rest,
      links_to_previous: b.number === 0 ? b.previous_hash === '' : Boolean(prev) && prev.hash === b.previous_hash,
      functions: transactions.map((t) => t.function || t.type),
      timestamp: transactions[0]?.timestamp ?? null,
    };
  });
  return { height, blocks: out, next_before: bottom > 0 ? bottom : null };
}

export async function getBlockDetail(number) {
  requireEnabled();
  const { height } = await chainInfo();
  if (number >= height) throw ApiError.notFound(`Block ${number} does not exist yet (height ${height})`);
  const b = await getBlock(number);
  const prev = number > 0 ? await getBlock(number - 1) : null;
  return { ...(await withLinks(b)), links_to_previous: number === 0 ? b.previous_hash === '' : prev.hash === b.previous_hash, height };
}

export async function findTransaction(txId) {
  requireEnabled();
  let block;
  try {
    block = decodeBlock(await fabric.qscc('GetBlockByTxID', txId));
  } catch (e) {
    const detail = String(e.details?.[0]?.message || e.message);
    // qscc answers a missing tx with an error naming it; anything else is an outage, not "not found"
    if (/not found|no such|failed to get block for txid/i.test(detail)) throw ApiError.notFound('No transaction with this id on the ledger');
    logger.warn(`explorer: tx lookup failed: ${detail}`);
    throw new ApiError(502, 'The ledger could not be read right now, please retry');
  }
  const linked = await withLinks(block);
  const tx = linked.transactions.find((t) => t.tx_id === txId);
  return { block: { number: block.number, hash: block.hash, previous_hash: block.previous_hash }, transaction: tx };
}

/** Ledger timeline for a PUBLIC campaign: approval, milestone submissions/decisions, transfers, completion. */
export async function campaignTimeline(campaignId) {
  requireEnabled();
  const { rows } = await query("SELECT id, title FROM campaigns WHERE id=$1 AND status IN ('active','approved','completed')", [campaignId]);
  if (!rows[0]) throw ApiError.notFound('Campaign not found');
  const records = await fabric.getCampaignTimeline(campaignId);
  return {
    campaign: rows[0],
    events: records.map((r) => ({
      record_type: r.recordType, ref_id: r.refId, payload_hash: r.payloadHash, signed_by_org: r.submitterMsp,
      tx_id: r.txId, timestamp: r.timestamp,
      decision: r.metadata?.decision ?? null, amount_paise: r.metadata?.amountPaise ?? null,
    })),
  };
}
