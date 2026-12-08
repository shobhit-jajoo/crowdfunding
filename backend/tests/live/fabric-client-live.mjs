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

const id = `live-client-${Date.now()}`;
const hash = '1111111111111111111111111111111111111111111111111111111111111111';

try {
  check(fabric.isEnabled(), 'fabric client reports enabled');
  const { txId, blockNumber } = await fabric.registerCampaign(id, hash, { category: 'education', goalAmountPaise: 25000000 });
  check(Boolean(txId), `RegisterCampaign submitted real tx (tx=${txId?.slice(0, 16)}… block=${blockNumber})`);

  const onchain = await fabric.readCampaign(id);
  check(onchain.payloadHash === hash, `ReadCampaign returns the committed payloadHash`);
  check(onchain.recordType === 'campaign_registered', `on-chain recordType = campaign_registered`);
  check(onchain.txId === txId, 'on-chain record carries the submitting txId');
  console.log('   on-chain record:', JSON.stringify(onchain));
} catch (e) {
  console.error('ERROR', e.message);
  fail++;
} finally {
  fabric.reset();
}
console.log(fail === 0 ? '\n✅ FABRIC CLIENT LIVE: ALL PASSED' : `\n❌ ${fail} CHECK(S) FAILED`);
process.exit(fail === 0 ? 0 : 1);
