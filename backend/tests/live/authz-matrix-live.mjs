// LIVE authorization + endorsement-policy matrix for the FundTrace three-org network.
// Talks to the peers DIRECTLY with each identity (not through fabricService's routing), so it proves
// what the NETWORK enforces, independent of what the backend chooses to do.
//
// Run INSIDE WSL from backend/ (needs admin/peer/orderer certificates that are never exported to the
// backend, plus `docker` for the peer-outage checks):
//   node tests/live/authz-matrix-live.mjs
import * as grpc from '@grpc/grpc-js';
import { connect, hash, signers } from '@hyperledger/fabric-gateway';
import { createPrivateKey, randomUUID, createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { execSync } from 'node:child_process';

const RUN = process.env.FT_RUN || `${process.env.HOME}/fundtrace/network`;
const ORGS = `${RUN}/organizations`;
const CHANNEL = 'fundtrace';
const CC = 'fundtrace';
const PEERS = {
  platform: { msp: 'PlatformMSP', port: 7051 },
  verification: { msp: 'VerificationMSP', port: 8051 },
  auditor: { msp: 'AuditorMSP', port: 9051 },
};
const OWNER = {
  RegisterCampaign: 'VerificationMSP',
  RegisterDonationProof: 'PlatformMSP',
  RegisterDocumentHash: 'PlatformMSP',
  RegisterMerkleRoot: 'PlatformMSP',
  AnchorAuditHead: 'AuditorMSP',
};

let fail = 0;
let passed = 0;
const check = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'} — ${m}`); if (c) passed++; else fail++; };
const hex = (s) => createHash('sha256').update(String(s)).digest('hex');
const first = (dir) => `${dir}/${readdirSync(dir)[0]}`;

/** An identity from cryptogen output. kind: 'user' (User1|Admin) | 'peer' | 'orderer-admin'. */
function identity(org, kind = 'User1') {
  let msp; let mspId;
  if (org === 'orderer') {
    msp = `${ORGS}/ordererOrganizations/fundtrace.net/users/Admin@fundtrace.net/msp`; mspId = 'OrdererMSP';
  } else {
    const dom = `${org}.fundtrace.net`;
    mspId = PEERS[org].msp;
    msp = kind === 'peer' ? `${ORGS}/peerOrganizations/${dom}/peers/peer0.${dom}/msp` : `${ORGS}/peerOrganizations/${dom}/users/${kind}@${dom}/msp`;
  }
  return { mspId, cert: readFileSync(first(`${msp}/signcerts`)), key: readFileSync(first(`${msp}/keystore`)) };
}

const open = [];
/** Gateway as `id`, connected to `viaOrg`'s peer (its own org's gateway peer by default). */
function gw(id, viaOrg) {
  const dom = `${viaOrg}.fundtrace.net`;
  const tls = readFileSync(`${ORGS}/peerOrganizations/${dom}/peers/peer0.${dom}/tls/ca.crt`);
  const client = new grpc.Client(`localhost:${PEERS[viaOrg].port}`, grpc.credentials.createSsl(tls), {
    'grpc.ssl_target_name_override': `peer0.${dom}`,
  });
  const gateway = connect({
    client, hash: hash.sha256,
    identity: { mspId: id.mspId, credentials: id.cert },
    signer: signers.newPrivateKeySigner(createPrivateKey(id.key)),
    evaluateOptions: () => ({ deadline: Date.now() + 10_000 }),
    endorseOptions: () => ({ deadline: Date.now() + 20_000 }),
    submitOptions: () => ({ deadline: Date.now() + 15_000 }),
    commitStatusOptions: () => ({ deadline: Date.now() + 60_000 }),
  });
  open.push(gateway, client);
  return gateway.getNetwork(CHANNEL).getContract(CC);
}

const errText = (e) => [e.message, ...(e.details || []).map((d) => d.message)].join(' | ');
async function trySubmit(contract, fn, args, opts = {}) {
  try {
    const commit = await contract.submitAsync(fn, { arguments: args, ...opts });
    const status = await commit.getStatus();
    return status.successful ? { ok: true, txId: commit.getTransactionId(), block: Number(status.blockNumber) } : { ok: false, code: status.code, err: `commit status ${status.code}` };
  } catch (e) {
    return { ok: false, err: errText(e) };
  }
}
async function tryEval(contract, fn, args = []) {
  try { return { ok: true, value: JSON.parse(Buffer.from(await contract.evaluateTransaction(fn, ...args)).toString()) }; } catch (e) { return { ok: false, err: errText(e) }; }
}

function argsFor(fn) {
  const id = `mx-${randomUUID()}`;
  switch (fn) {
    case 'RegisterCampaign': return [id, hex(id), '{}'];
    case 'RegisterDonationProof': return [id, `cmp-${id}`, hex(id), '{}'];
    case 'RegisterDocumentHash': return [id, `cmp-${id}`, hex(id), '{}'];
    case 'RegisterMerkleRoot': return [id, hex(id), '3', '{}'];
    case 'AnchorAuditHead': return [hex(id), '1', hex(`${id}-head`), '{}'];
    default: throw new Error(fn);
  }
}
const readBack = {
  RegisterCampaign: (a) => ['ReadCampaign', [a[0]]],
  RegisterDonationProof: (a) => ['ReadDonationProof', [a[0]]],
  RegisterDocumentHash: (a) => ['ReadDocumentHash', [a[0]]],
  RegisterMerkleRoot: (a) => ['ReadMerkleRoot', [a[0]]],
  AnchorAuditHead: (a) => ['ReadAuditAnchor', [a[0], a[1]]],
};

const docker = (cmd) => execSync(`docker ${cmd}`, { stdio: 'pipe' }).toString().trim();
async function waitForPeer(org) {
  const c = gw(identity(org), org);
  for (let i = 0; i < 30; i++) {
    if ((await tryEval(c, 'WhoAmI')).ok) return true;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

try {
  const users = Object.fromEntries(Object.keys(PEERS).map((o) => [o, gw(identity(o), o)]));

  console.log('\n— identities: the ledger sees each org as itself');
  for (const [org, c] of Object.entries(users)) {
    const r = await tryEval(c, 'WhoAmI');
    check(r.ok && r.value.mspId === PEERS[org].msp && r.value.role === 'client', `${org} User1 -> ${JSON.stringify(r.value ?? r.err)}`);
  }

  console.log('\n— write matrix: 5 write transactions × 3 organizations');
  const written = {};
  for (const fn of Object.keys(OWNER)) {
    for (const [org, c] of Object.entries(users)) {
      const args = argsFor(fn);
      const r = await trySubmit(c, fn, args);
      const shouldPass = PEERS[org].msp === OWNER[fn];
      if (shouldPass) {
        check(r.ok, `AUTHORIZED   ${PEERS[org].msp.padEnd(15)} ${fn} committed (block ${r.block ?? '-'})${r.ok ? '' : ` — ${r.err}`}`);
        if (r.ok) written[fn] = args;
      } else {
        check(!r.ok && /ACCESS DENIED/.test(r.err || ''), `UNAUTHORIZED ${PEERS[org].msp.padEnd(15)} ${fn} rejected by chaincode${r.ok ? ' — BUT IT COMMITTED' : ''}`);
        const [rf, ra] = readBack[fn](args);
        check(!(await tryEval(users.platform, rf, ra)).ok, `             nothing was written by the rejected ${fn}`);
      }
    }
  }

  console.log('\n— read matrix: every member org reads every record type, and sees who signed it');
  for (const [fn, args] of Object.entries(written)) {
    const [rf, ra] = readBack[fn](args);
    for (const [org, c] of Object.entries(users)) {
      const r = await tryEval(c, rf, ra);
      check(r.ok && r.value.submitterMsp === OWNER[fn], `${PEERS[org].msp.padEnd(15)} ${rf} -> signed by ${r.value?.submitterMsp ?? r.err}`);
    }
  }
  const pol = await tryEval(users.auditor, 'GetAccessPolicy');
  check(pol.ok && pol.value.RegisterCampaign.orgs[0] === 'VerificationMSP', 'GetAccessPolicy publishes the role-bound policy');

  console.log('\n— other identities');
  const vAdmin = gw(identity('verification', 'Admin'), 'verification');
  const ra = await trySubmit(vAdmin, 'RegisterCampaign', argsFor('RegisterCampaign'));
  check(ra.ok, `owning org's ADMIN identity may write (VerificationMSP Admin RegisterCampaign)${ra.ok ? '' : ` — ${ra.err}`}`);
  const peerId = gw(identity('platform', 'peer'), 'platform');
  const rp = await trySubmit(peerId, 'RegisterDonationProof', argsFor('RegisterDonationProof'));
  check(!rp.ok, `a PEER certificate cannot submit, even for its own org's function (${(rp.err || '').slice(0, 80)}…)`);
  const orderer = gw(identity('orderer'), 'platform');
  const ro = await tryEval(orderer, 'WhoAmI');
  const rw = await trySubmit(orderer, 'RegisterDonationProof', argsFor('RegisterDonationProof'));
  check(!ro.ok && !rw.ok, 'a NON-MEMBER org (OrdererMSP admin) can neither read nor write the channel');

  console.log('\n— endorsement policy OutOf(2, Platform, Verification, Auditor)');
  const a1 = argsFor('RegisterDonationProof');
  const single = await trySubmit(users.platform, 'RegisterDonationProof', a1, { endorsingOrganizations: ['PlatformMSP'] });
  check(!single.ok && single.code === 10, `endorsed by PlatformMSP ALONE -> rejected at validation (ENDORSEMENT_POLICY_FAILURE, code ${single.code ?? single.err})`);
  check(!(await tryEval(users.platform, 'ReadDonationProof', [a1[0]])).ok, '   the single-org write did not reach the ledger');
  const two = await trySubmit(users.platform, 'RegisterDonationProof', argsFor('RegisterDonationProof'), { endorsingOrganizations: ['PlatformMSP', 'AuditorMSP'] });
  check(two.ok, `endorsed by PlatformMSP + AuditorMSP -> committed${two.ok ? '' : ` — ${two.err}`}`);

  console.log('\n— availability: one org down is tolerated, two orgs down halts writes');
  try {
    docker('stop peer0.auditor.fundtrace.net');
    const down1 = await trySubmit(users.platform, 'RegisterDonationProof', argsFor('RegisterDonationProof'));
    check(down1.ok, `Auditor peer DOWN -> Platform write still commits (Platform + Verification)${down1.ok ? '' : ` — ${down1.err}`}`);
    docker('stop peer0.verification.fundtrace.net');
    const down2 = await trySubmit(users.platform, 'RegisterDonationProof', argsFor('RegisterDonationProof'));
    check(!down2.ok, 'Auditor AND Verification peers DOWN -> the platform cannot write alone');
  } finally {
    docker('start peer0.auditor.fundtrace.net peer0.verification.fundtrace.net');
  }
  check(await waitForPeer('verification') && await waitForPeer('auditor'), 'both peers back online');
  const after = await trySubmit(users.platform, 'RegisterDonationProof', argsFor('RegisterDonationProof'));
  check(after.ok, 'writes resume once the peers return');
} catch (e) {
  console.error('ERROR', e.stack || e.message);
  fail++;
} finally {
  for (const x of open) { try { x.close(); } catch { /* ignore */ } }
}
console.log(fail === 0 ? `\n✅ AUTHZ MATRIX LIVE: ALL ${passed} PASSED` : `\n❌ ${fail} CHECK(S) FAILED (${passed} passed)`);
process.exit(fail === 0 ? 0 : 1);
