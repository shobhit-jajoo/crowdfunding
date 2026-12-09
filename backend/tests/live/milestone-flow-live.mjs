// LIVE: milestone -> decision -> fund-transfer -> completion rules of chaincode v1.2.0, enforced by the
// NETWORK across organizations (each identity talks to its own peer directly; no backend involved).
// Run INSIDE WSL from backend/:  node tests/live/milestone-flow-live.mjs
import * as grpc from '@grpc/grpc-js';
import { connect, hash, signers } from '@hyperledger/fabric-gateway';
import { createPrivateKey, randomUUID, createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

const RUN = process.env.FT_RUN || `${process.env.HOME}/fundtrace/network`;
const ORGS = `${RUN}/organizations`;
const PEERS = { platform: 7051, verification: 8051, auditor: 9051 };
const MSP = { platform: 'PlatformMSP', verification: 'VerificationMSP', auditor: 'AuditorMSP' };

let fail = 0;
let passed = 0;
const check = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} — ${m}`); if (c) passed++; else fail++; };
const hex = (s) => createHash('sha256').update(String(s)).digest('hex');
const first = (dir) => `${dir}/${readdirSync(dir)[0]}`;

const open = [];
function contractFor(org) {
  const dom = `${org}.fundtrace.net`;
  const msp = `${ORGS}/peerOrganizations/${dom}/users/User1@${dom}/msp`;
  const tls = readFileSync(`${ORGS}/peerOrganizations/${dom}/peers/peer0.${dom}/tls/ca.crt`);
  const client = new grpc.Client(`localhost:${PEERS[org]}`, grpc.credentials.createSsl(tls), { 'grpc.ssl_target_name_override': `peer0.${dom}` });
  const gateway = connect({
    client, hash: hash.sha256,
    identity: { mspId: MSP[org], credentials: readFileSync(first(`${msp}/signcerts`)) },
    signer: signers.newPrivateKeySigner(createPrivateKey(readFileSync(first(`${msp}/keystore`)))),
    evaluateOptions: () => ({ deadline: Date.now() + 10_000 }),
    endorseOptions: () => ({ deadline: Date.now() + 20_000 }),
    submitOptions: () => ({ deadline: Date.now() + 15_000 }),
    commitStatusOptions: () => ({ deadline: Date.now() + 60_000 }),
  });
  open.push(gateway, client);
  return gateway.getNetwork('fundtrace').getContract('fundtrace');
}

const errText = (e) => [e.message, ...(e.details || []).map((d) => d.message)].join(' | ');
async function submit(c, fn, ...args) {
  try {
    const commit = await c.submitAsync(fn, { arguments: args });
    const status = await commit.getStatus();
    return status.successful
      ? { ok: true, txId: commit.getTransactionId(), value: JSON.parse(Buffer.from(commit.getResult()).toString() || 'null') }
      : { ok: false, err: `commit status ${status.code}` };
  } catch (e) { return { ok: false, err: errText(e) }; }
}
async function read(c, fn, ...args) {
  try { return { ok: true, value: JSON.parse(Buffer.from(await c.evaluateTransaction(fn, ...args)).toString()) }; } catch (e) { return { ok: false, err: errText(e) }; }
}
const denied = (r) => !r.ok && /ACCESS DENIED/.test(r.err || '');

try {
  const P = contractFor('platform');
  const V = contractFor('verification');
  const A = contractFor('auditor');
  const cid = randomUUID();
  const mid = randomUUID();
  const rid = randomUUID();

  console.log('\n— authorization: each new write belongs to exactly one organization');
  const attempts = {
    RegisterMilestoneSubmission: [mid, cid, '1', hex('s'), '{}'],
    RecordMilestoneDecision: [mid, cid, '1', 'approved', hex('d'), '{}'],
    RecordFundTransfer: [rid, mid, cid, hex('t'), '{"amountPaise":100}'],
    RecordCampaignCompletion: [cid, hex('c'), '{}'],
  };
  const owner = { RegisterMilestoneSubmission: 'platform', RecordMilestoneDecision: 'verification', RecordFundTransfer: 'platform', RecordCampaignCompletion: 'platform' };
  const byOrg = { platform: P, verification: V, auditor: A };
  for (const [fn, args] of Object.entries(attempts)) {
    for (const org of Object.keys(byOrg).filter((o) => o !== owner[fn])) {
      check(denied(await submit(byOrg[org], fn, ...args)), `${MSP[org].padEnd(15)} ${fn} -> ACCESS DENIED`);
    }
  }
  const pol = await read(A, 'GetAccessPolicy');
  check(pol.ok && pol.value.RecordMilestoneDecision.orgs[0] === 'VerificationMSP' && pol.value.RecordFundTransfer.orgs[0] === 'PlatformMSP',
    'GetAccessPolicy publishes the new role bindings');

  console.log('\n— ordering: the ledger refuses steps out of order');
  let r = await submit(V, 'RecordMilestoneDecision', mid, cid, '1', 'approved', hex('d1'), '{}');
  check(!r.ok && /not on the ledger/.test(r.err), 'no decision without a registered submission');
  r = await submit(P, 'RecordFundTransfer', rid, mid, cid, hex('t'), '{"amountPaise":100}');
  check(!r.ok && /no approval/.test(r.err), 'no transfer without an approval');
  r = await submit(P, 'RecordCampaignCompletion', cid, hex('c'), '{}');
  check(!r.ok && /never registered/.test(r.err), 'no completion for a campaign that was never approved on the ledger');

  console.log('\n— a full milestone life cycle');
  const reg = await submit(V, 'RegisterCampaign', cid, hex(`campaign-${cid}`), '{}');
  check(reg.ok, 'VerificationMSP registers (approves) the campaign');
  const s1 = await submit(P, 'RegisterMilestoneSubmission', mid, cid, '1', hex('s1'), '{"seq":1}');
  check(s1.ok, 'PlatformMSP registers submission #1');
  r = await submit(P, 'RegisterMilestoneSubmission', mid, cid, '1', hex('s1-other'), '{}');
  check(!r.ok && /different hash/.test(r.err), 'submission #1 cannot be overwritten with another hash');
  r = await submit(V, 'RecordMilestoneDecision', mid, randomUUID(), '1', 'approved', hex('x'), '{}');
  check(!r.ok && /does not match/.test(r.err), 'a decision naming another campaign is refused');
  const d1 = await submit(V, 'RecordMilestoneDecision', mid, cid, '1', 'rejected', hex('d1'), '{}');
  check(d1.ok, 'VerificationMSP rejects submission #1');
  const s2 = await submit(P, 'RegisterMilestoneSubmission', mid, cid, '2', hex('s2'), '{"seq":1}');
  check(s2.ok, 'PlatformMSP registers submission #2 (resubmission)');
  const d2 = await submit(V, 'RecordMilestoneDecision', mid, cid, '2', 'approved', hex('d2'), '{}');
  check(d2.ok && d2.value.metadata.submissionHash === hex('s2'), 'VerificationMSP approves #2; the decision is chained to the submission hash');
  r = await submit(V, 'RecordMilestoneDecision', mid, cid, '2', 'approved', hex('d2'), '{}');
  check(r.ok && r.value.txId === d2.txId, 'replaying the same decision is idempotent (returns the original record)');
  r = await submit(P, 'RegisterMilestoneSubmission', mid, cid, '3', hex('s3'), '{}');
  check(!r.ok && /already approved/.test(r.err), 'no further submissions after approval');

  r = await submit(P, 'RecordFundTransfer', rid, mid, cid, hex('t'), '{"amountPaise":-5}');
  check(!r.ok && /positive integer/.test(r.err), 'a transfer needs a positive amount');
  const t1 = await submit(P, 'RecordFundTransfer', rid, mid, cid, hex('t'), '{"amountPaise":4000000,"method":"bank_transfer"}');
  check(t1.ok && t1.value.metadata.approvalTxId === d2.txId, 'PlatformMSP records the transfer; it points at the approving transaction');
  r = await submit(P, 'RecordFundTransfer', randomUUID(), mid, cid, hex('t2'), '{"amountPaise":1}');
  check(!r.ok && /already has a recorded transfer/.test(r.err), 'a second transfer for the same milestone is refused');
  const done = await submit(P, 'RecordCampaignCompletion', cid, hex('c'), '{"milestones":1}');
  check(done.ok, 'PlatformMSP records completion');
  r = await submit(P, 'RecordCampaignCompletion', cid, hex('c-other'), '{}');
  check(!r.ok && /already recorded/.test(r.err), 'completion is final');

  console.log('\n— every org reads the same history');
  for (const [org, c] of Object.entries(byOrg)) {
    const t = await read(c, 'ReadFundTransfer', rid);
    check(t.ok && t.value.submitterMsp === 'PlatformMSP' && t.value.metadata.amountPaise === 4000000, `${MSP[org].padEnd(15)} ReadFundTransfer -> signed by ${t.value?.submitterMsp ?? t.err}`);
  }
  const dec = await read(A, 'ReadMilestoneDecision', mid, '1');
  check(dec.ok && dec.value.submitterMsp === 'VerificationMSP' && dec.value.metadata.decision === 'rejected', 'the rejection of #1 stays on the ledger');
  const tl = await read(A, 'GetCampaignTimeline', cid);
  const types = tl.value?.map((x) => x.recordType);
  check(JSON.stringify(types) === JSON.stringify(['campaign_registered', 'milestone_submitted', 'milestone_rejected', 'milestone_submitted', 'milestone_approved', 'fund_transfer_ref', 'campaign_completed']),
    `GetCampaignTimeline (Auditor view) -> ${types?.join(' > ') ?? tl.err}`);
  const commits = await read(A, 'GetAllCommitments');
  const n = (tx) => commits.value?.filter((x) => x.txId === tx).length;
  check(commits.ok && n(d2.txId) === 1 && n(t1.txId) === 1, 'pointer copies (milestone~approved / ~transfer) are not double-listed as commitments');
} catch (e) {
  console.error('ERROR', e.stack || e.message);
  fail++;
} finally {
  for (const x of open) { try { x.close(); } catch { /* ignore */ } }
}
console.log(fail === 0 ? `\n✅ MILESTONE FLOW LIVE: ALL ${passed} PASSED` : `\n❌ ${fail} CHECK(S) FAILED (${passed} passed)`);
process.exit(fail === 0 ? 0 : 1);
