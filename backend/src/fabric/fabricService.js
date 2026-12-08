// High-level Fabric operations for FundTrace. Connection is created lazily and cached; on any error
// it is reset so the next call reconnects. All methods throw on failure — callers decide how to react
// (e.g. approval still succeeds in the DB even if anchoring fails: blockchain downtime tolerance).
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { newGateway } from './gateway.js';

let cached = null; // { gateway, client, contract }

export function isEnabled() {
  return config.fabric.enabled;
}

function getContract() {
  if (cached) return cached.contract;
  const { gateway, client } = newGateway();
  const network = gateway.getNetwork(config.fabric.channel);
  const contract = network.getContract(config.fabric.chaincode);
  cached = { gateway, client, contract };
  logger.info(`Fabric gateway connected: channel=${config.fabric.channel} chaincode=${config.fabric.chaincode}`);
  return contract;
}

export function reset() {
  if (!cached) return;
  try { cached.gateway.close(); } catch { /* ignore */ }
  try { cached.client.close(); } catch { /* ignore */ }
  cached = null;
}

export async function registerCampaign(campaignId, payloadHash, metadata) {
  const contract = getContract();
  try {
    const commit = await contract.submitAsync('RegisterCampaign', {
      arguments: [campaignId, payloadHash, JSON.stringify(metadata || {})],
    });
    const txId = commit.getTransactionId();
    const status = await commit.getStatus();
    if (!status.successful) throw new Error(`Transaction ${txId} was not committed (code ${status.code})`);
    return { txId, blockNumber: Number(status.blockNumber) };
  } catch (e) {
    reset();
    throw e;
  }
}

export async function readCampaign(campaignId) {
  const contract = getContract();
  try {
    const bytes = await contract.evaluateTransaction('ReadCampaign', campaignId);
    return JSON.parse(Buffer.from(bytes).toString());
  } catch (e) {
    reset();
    throw e;
  }
}

export async function registerDonationProof(donationId, campaignId, payloadHash, metadata) {
  const contract = getContract();
  try {
    const commit = await contract.submitAsync('RegisterDonationProof', {
      arguments: [donationId, campaignId, payloadHash, JSON.stringify(metadata || {})],
    });
    const txId = commit.getTransactionId();
    const status = await commit.getStatus();
    if (!status.successful) throw new Error(`Transaction ${txId} was not committed (code ${status.code})`);
    return { txId, blockNumber: Number(status.blockNumber) };
  } catch (e) {
    reset();
    throw e;
  }
}

export async function readDonationProof(donationId) {
  const contract = getContract();
  try {
    const bytes = await contract.evaluateTransaction('ReadDonationProof', donationId);
    return JSON.parse(Buffer.from(bytes).toString());
  } catch (e) {
    reset();
    throw e;
  }
}

async function submit(fn, args) {
  const contract = getContract();
  try {
    const commit = await contract.submitAsync(fn, { arguments: args });
    const txId = commit.getTransactionId();
    const status = await commit.getStatus();
    if (!status.successful) throw new Error(`Transaction ${txId} was not committed (code ${status.code})`);
    return { txId, blockNumber: Number(status.blockNumber) };
  } catch (e) {
    reset();
    throw e;
  }
}

async function evaluate(fn, args) {
  const contract = getContract();
  try {
    const bytes = await contract.evaluateTransaction(fn, ...args);
    return JSON.parse(Buffer.from(bytes).toString());
  } catch (e) {
    reset();
    throw e;
  }
}

export const registerDocumentHash = (docId, campaignId, sha256, metadata) =>
  submit('RegisterDocumentHash', [docId, campaignId, sha256, JSON.stringify(metadata || {})]);
export const readDocumentHash = (docId) => evaluate('ReadDocumentHash', [docId]);
export const findDocumentsByHash = (sha256) => evaluate('FindDocumentsByHash', [sha256]);

export const registerMerkleRoot = (batchId, root, leafCount, metadata) =>
  submit('RegisterMerkleRoot', [batchId, root, String(leafCount), JSON.stringify(metadata || {})]);
export const readMerkleRoot = (batchId) => evaluate('ReadMerkleRoot', [batchId]);
