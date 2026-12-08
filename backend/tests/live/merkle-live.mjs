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

// LIVE test: a Merkle root committing many donation proofs is anchored in ONE Fabric transaction,
// and an inclusion proof checks out against the root read back from the ledger.
// Run INSIDE WSL with the network up + chaincode deployed:  node tests/live/merkle-live.mjs
const { createHash, randomUUID } = await import('node:crypto');
const { buildTree, proofFor, verifyProof } = await import('../../src/utils/merkle.js');
const leaves = Array.from({ length: 25 }, (_, i) => createHash('sha256').update(`live-donation-${i}-${Date.now()}`).digest('hex'));
const { root, levels } = buildTree(leaves);
const batchId = randomUUID();

try {
  const { txId, blockNumber } = await fabric.registerMerkleRoot(batchId, root, leaves.length, { kind: 'donation_batch' });
  check(Boolean(txId), `RegisterMerkleRoot: 25 donations committed in one tx (tx=${txId.slice(0, 16)}… block=${blockNumber})`);
  const rec = await fabric.readMerkleRoot(batchId);
  check(rec.payloadHash === root && rec.metadata.leafCount === 25, 'ReadMerkleRoot returns the root + leaf count');
  const proof = proofFor(levels, 17);
  check(verifyProof(leaves[17], proof, rec.payloadHash), `donation #17 proves into the ON-CHAIN root with ${proof.length} hashes`);
  check(!verifyProof(createHash('sha256').update('forged').digest('hex'), proof, rec.payloadHash), 'a forged donation does not');
  let rejected = false;
  try { await fabric.registerMerkleRoot(batchId, 'e'.repeat(64), 25, {}); } catch { rejected = true; }
  check(rejected, 'a different root for the same batch is rejected (immutability)');
} catch (e) {
  console.error('ERROR', e.message);
  fail++;
} finally {
  fabric.reset();
}
console.log(fail === 0 ? '\n✅ MERKLE LIVE: ALL PASSED' : `\n❌ ${fail} CHECK(S) FAILED`);
process.exit(fail === 0 ? 0 : 1);
