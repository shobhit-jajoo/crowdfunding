// LIVE test against the FundTrace three-org Fabric network (see ./_env.mjs for how to run).
import './_env.mjs';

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
  check(rec.submitterMsp === 'PlatformMSP', `document hash signed by PlatformMSP (got ${rec.submitterMsp})`);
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
