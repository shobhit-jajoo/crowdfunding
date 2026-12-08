// Blockchain FAILURE / downtime scenario (FABRIC_ENABLED=false in tests).
// Proves: a valid approval is never lost when the blockchain is unavailable, the chain record is
// tracked as pending, and verification never falsely reports "verified".
import './setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, resetDb, createUserAndLogin, pool } from './helpers.js';

let server, base, creator, admin;
before(() => { ({ server, base } = startServer()); });
after(async () => { await new Promise((r) => server.close(r)); await pool.end(); });
beforeEach(async () => {
  await resetDb();
  creator = await createUserAndLogin(base, { role: 'campaign_creator', email: 'creator@example.com' });
  admin = await createUserAndLogin(base, { role: 'administrator', email: 'admin@example.com' });
});

const VALID = {
  title: 'Solar lamps for Barpeta schools',
  summary: 'Provide solar study lamps to students without reliable power.',
  description: 'Many students cannot study after dark. '.repeat(3),
  category: 'education',
  goal_amount: 180000,
  deadline: new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10),
};

async function approvedCampaign() {
  const { body } = await api(base, 'POST', '/campaigns', { token: creator.token, body: VALID });
  const id = body.campaign.id;
  await api(base, 'POST', `/campaigns/${id}/submit`, { token: creator.token });
  await api(base, 'POST', `/campaigns/${id}/approve`, { token: admin.token });
  return id;
}

test('approval succeeds and the campaign is active even though Fabric is unavailable', async () => {
  const id = await approvedCampaign();
  const { status, body } = await api(base, 'GET', `/campaigns/${id}`);
  assert.equal(status, 200);
  assert.equal(body.campaign.status, 'active');
});

test('a chain record is created and left pending when the blockchain is down', async () => {
  const id = await approvedCampaign();
  const { status, body } = await api(base, 'GET', `/campaigns/${id}/chain`);
  assert.equal(status, 200);
  assert.ok(body.record, 'a chain record should exist');
  assert.equal(body.record.commit_status, 'pending');
  assert.match(body.record.payload_sha256, /^[0-9a-f]{64}$/);
  assert.equal(body.record.fabric_tx_id, null);
});

test('verify never reports "verified" when the record is not committed on-chain', async () => {
  const id = await approvedCampaign();
  const { status, body } = await api(base, 'GET', `/campaigns/${id}/verify`);
  assert.equal(status, 200);
  assert.equal(body.verified, false);
  assert.match(body.message, /not committed|unavailable/i);
});

test('the payload hash is deterministic for the same campaign data', async () => {
  const id = await approvedCampaign();
  const first = (await api(base, 'GET', `/campaigns/${id}/chain`)).body.record.payload_sha256;
  // retry anchoring (still disabled) -> new pending record, same hash
  await api(base, 'POST', `/campaigns/${id}/anchor/retry`, { token: admin.token });
  const second = (await api(base, 'GET', `/campaigns/${id}/chain`)).body.record.payload_sha256;
  assert.equal(first, second);
});

test('retry anchoring is admin-only', async () => {
  const id = await approvedCampaign();
  const { status } = await api(base, 'POST', `/campaigns/${id}/anchor/retry`, { token: creator.token });
  assert.equal(status, 403);
});
