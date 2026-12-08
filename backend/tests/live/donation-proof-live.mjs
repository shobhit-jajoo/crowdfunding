// LIVE test of the backend's Fabric client (gateway.js + fabricService.js) against the real network.
// Run INSIDE WSL (so localhost:7051 reaches the peer): node tests/live/fabric-client-live.mjs
// Requires the network up + fundtrace chaincode deployed.
import { readdirSync } from 'node:fs';

const ORG = `${process.env.HOME}/fundtrace/fabric-samples/test-network/organizations/peerOrganizations/org1.example.com`;
const signdir = `${ORG}/users/User1@org1.example.com/msp/signcerts`;
const keydir = `${ORG}/users/User1@org1.example.com/msp/keystore`;

process.env.FABRIC_ENABLED = 'true';
process.env.FABRIC_CHANNEL = 'mychannel';
process.env.FABRIC_CHAINCODE = 'fundtrace';
process.env.FABRIC_MSP_ID = 'Org1MSP';
process.env.FABRIC_PEER_ENDPOINT = 'localhost:7051';
process.env.FABRIC_PEER_HOST_ALIAS = 'peer0.org1.example.com';
process.env.FABRIC_TLS_CERT_PATH = `${ORG}/peers/peer0.org1.example.com/tls/ca.crt`;
process.env.FABRIC_CERT_PATH = `${signdir}/${readdirSync(signdir)[0]}`;
process.env.FABRIC_KEY_PATH = `${keydir}/${readdirSync(keydir)[0]}`;

const fabric = await import('../../src/fabric/fabricService.js');

let fail = 0;
const check = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} — ${m}`); if (!c) fail++; };

// LIVE test of the donation-proof chaincode functions (RegisterDonationProof / ReadDonationProof).
// Run INSIDE WSL with the network up + fundtrace chaincode deployed:
//   node tests/live/donation-proof-live.mjs
const donationId = `live-don-${Date.now()}`;
const campaignId = `live-cmp-${Date.now()}`;
const h1 = 'a'.repeat(64);
const h2 = 'b'.repeat(64);

try {
  const { txId, blockNumber } = await fabric.registerDonationProof(donationId, campaignId, h1, { kind: 'donation' });
  check(Boolean(txId), `RegisterDonationProof committed (tx=${txId.slice(0, 16)}… block=${blockNumber})`);
  const rec = await fabric.readDonationProof(donationId);
  check(rec.payloadHash === h1, 'ReadDonationProof returns the committed hash');
  check(rec.recordType === 'donation_proof' && rec.metadata.campaignId === campaignId, 'record type + campaign link correct');
  check(rec.txId === txId, 'on-chain record carries the submitting txId');

  const again = await fabric.registerDonationProof(donationId, campaignId, h1, {});
  check(again.txId !== undefined, 'identical re-registration is idempotent (safe retry)');

  let rejected = false;
  try { await fabric.registerDonationProof(donationId, campaignId, h2, {}); } catch { rejected = true; }
  check(rejected, 'a DIFFERENT hash for the same donation is rejected by the chaincode (immutability)');
  const still = await fabric.readDonationProof(donationId);
  check(still.payloadHash === h1, 'ledger still holds the original hash');
  console.log('   on-chain record:', JSON.stringify(still));
} catch (e) {
  console.error('ERROR', e.message);
  fail++;
} finally {
  fabric.reset();
}
console.log(fail === 0 ? '\n✅ DONATION PROOF LIVE: ALL PASSED' : `\n❌ ${fail} CHECK(S) FAILED`);
process.exit(fail === 0 ? 0 : 1);
