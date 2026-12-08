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
