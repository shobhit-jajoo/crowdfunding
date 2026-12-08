// LIVE Fabric integration test (success path). NOT part of `npm test`.
// Requires: network up + fundtrace chaincode deployed + crypto in backend/.fabric/.
// Run:  node tests/live/fabric-live.mjs
const FAB = 'C:/Users/jajoo/OneDrive/Dokumen/allfolders/crowdfunding/backend/.fabric';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://postgres@localhost:5432/fundtrace_test';
process.env.JWT_SECRET = 'live-test-secret';
process.env.FABRIC_ENABLED = 'true';
process.env.FABRIC_CHANNEL = 'mychannel';
process.env.FABRIC_CHAINCODE = 'fundtrace';
process.env.FABRIC_MSP_ID = 'Org1MSP';
process.env.FABRIC_PEER_ENDPOINT = 'localhost:7051';
process.env.FABRIC_PEER_HOST_ALIAS = 'peer0.org1.example.com';
process.env.FABRIC_TLS_CERT_PATH = `${FAB}/tlsca.crt`;
process.env.FABRIC_CERT_PATH = `${FAB}/user-cert.pem`;
process.env.FABRIC_KEY_PATH = `${FAB}/user-key.pem`;

const { createApp } = await import('../../src/app.js');
const { pool } = await import('../../src/db/pool.js');
const { createUser } = await import('../../src/models/user.model.js');
const { hashPassword } = await import('../../src/utils/password.js');

let failures = 0;
const check = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };

const server = createApp().listen(0);
const base = `http://127.0.0.1:${server.address().port}/api`;
const req = async (method, path, { token, body } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
};

try {
  await pool.query('TRUNCATE users, campaigns, documents, donations, milestones, milestone_votes, blockchain_records, audit_log RESTART IDENTITY CASCADE');
  await createUser({ email: 'creator@live.test', fullName: 'Live Creator', passwordHash: await hashPassword('secret123'), role: 'campaign_creator' });
  await createUser({ email: 'admin@live.test', fullName: 'Live Admin', passwordHash: await hashPassword('secret123'), role: 'administrator' });
  const creator = (await req('POST', '/auth/login', { body: { email: 'creator@live.test', password: 'secret123' } })).body.token;
  const admin = (await req('POST', '/auth/login', { body: { email: 'admin@live.test', password: 'secret123' } })).body.token;

  const create = await req('POST', '/campaigns', { token: creator, body: {
    title: 'Live clean water project', summary: 'Install a water filtration unit for a village.',
    description: 'A real integration-test campaign anchored on Fabric. '.repeat(2),
    category: 'community', goal_amount: 300000,
    deadline: new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10),
  } });
  const id = create.body.campaign.id;
  check(create.status === 201, 'campaign created');
  await req('POST', `/campaigns/${id}/submit`, { token: creator });
  const appr = await req('POST', `/campaigns/${id}/approve`, { token: admin });
  check(appr.status === 200 && appr.body.campaign.status === 'active', 'admin approved -> active');

  const chain = await req('GET', `/campaigns/${id}/chain`);
  const r = chain.body.record;
  check(r?.commit_status === 'committed', `chain record committed (tx=${r?.fabric_tx_id?.slice(0, 16)}… block=${r?.block_number})`);
  check(/^[0-9a-f]{64}$/.test(r?.payload_sha256 || ''), 'payload hash recorded on the record');

  const ver = await req('GET', `/campaigns/${id}/verify`);
  check(ver.body.verified === true, `verify -> verified=true (${ver.body.message})`);
  check(ver.body.onchain_hash === ver.body.expected_hash, 'on-chain hash matches freshly-computed hash');

  await pool.query('UPDATE campaigns SET goal_amount = goal_amount + 100 WHERE id=$1', [id]);
  const ver2 = await req('GET', `/campaigns/${id}/verify`);
  check(ver2.body.verified === false, 'tampering with the DB makes verification FAIL (tamper-evident)');

  await pool.query('UPDATE campaigns SET goal_amount = goal_amount - 100 WHERE id=$1', [id]);
  const ver3 = await req('GET', `/campaigns/${id}/verify`);
  check(ver3.body.verified === true, 'restoring the data makes verification pass again');
} catch (e) {
  console.error('ERROR', e);
  failures++;
} finally {
  await new Promise((r) => server.close(r));
  await pool.end().catch(() => {});
}
console.log(failures === 0 ? '\n✅ ALL LIVE CHECKS PASSED' : `\n❌ ${failures} LIVE CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
