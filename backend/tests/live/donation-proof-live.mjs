// LIVE test against the FundTrace three-org Fabric network (see ./_env.mjs for how to run).
import './_env.mjs';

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
  check(rec.submitterMsp === 'PlatformMSP', `donation proof signed by PlatformMSP (got ${rec.submitterMsp})`);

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
