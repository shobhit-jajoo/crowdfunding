// LIVE test against the FundTrace three-org Fabric network (see ./_env.mjs for how to run).
import './_env.mjs';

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
  check(onchain.submitterMsp === 'VerificationMSP', `campaign approval signed by VerificationMSP (got ${onchain.submitterMsp})`);
  console.log('   on-chain record:', JSON.stringify(onchain));
} catch (e) {
  console.error('ERROR', e.message);
  fail++;
} finally {
  fabric.reset();
}
console.log(fail === 0 ? '\n✅ FABRIC CLIENT LIVE: ALL PASSED' : `\n❌ ${fail} CHECK(S) FAILED`);
process.exit(fail === 0 ? 0 : 1);
