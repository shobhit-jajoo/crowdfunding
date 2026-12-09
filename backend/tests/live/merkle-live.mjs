// LIVE test against the FundTrace three-org Fabric network (see ./_env.mjs for how to run).
import './_env.mjs';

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
  check(rec.submitterMsp === 'PlatformMSP', `Merkle root signed by PlatformMSP (got ${rec.submitterMsp})`);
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
