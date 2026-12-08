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

// LIVE test of the document-integrity chaincode functions. Run INSIDE WSL with the network up +
// fundtrace chaincode deployed:  node tests/live/document-hash-live.mjs
const { createHash } = await import('node:crypto');
const docId = `live-doc-${Date.now()}`;
const campaignId = `live-cmp-${Date.now()}`;
const fileHash = createHash('sha256').update(`%PDF-1.4 live test ${Date.now()}`).digest('hex');

try {
  const { txId, blockNumber } = await fabric.registerDocumentHash(docId, campaignId, fileHash, { kind: 'document' });
  check(Boolean(txId), `RegisterDocumentHash committed (tx=${txId.slice(0, 16)}… block=${blockNumber})`);
  const rec = await fabric.readDocumentHash(docId);
  check(rec.payloadHash === fileHash && rec.recordType === 'document_hash', 'ReadDocumentHash returns the committed hash');
  const found = await fabric.findDocumentsByHash(fileHash);
  check(found.length === 1 && found[0].refId === docId, 'FindDocumentsByHash locates the document by its file hash');
  check((await fabric.findDocumentsByHash('0'.repeat(64))).length === 0, 'an unknown hash finds nothing');
  let rejected = false;
  try { await fabric.registerDocumentHash(docId, campaignId, 'f'.repeat(64), {}); } catch { rejected = true; }
  check(rejected, 'a different hash for the same document is rejected (immutability)');
  console.log('   on-chain record:', JSON.stringify(rec));
} catch (e) {
  console.error('ERROR', e.message);
  fail++;
} finally {
  fabric.reset();
}
console.log(fail === 0 ? '\n✅ DOCUMENT HASH LIVE: ALL PASSED' : `\n❌ ${fail} CHECK(S) FAILED`);
process.exit(fail === 0 ? 0 : 1);
