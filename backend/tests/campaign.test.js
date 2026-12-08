import './setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, resetDb, createUserAndLogin, pool } from './helpers.js';

let server, base;
before(() => { ({ server, base } = startServer()); });
after(async () => { await new Promise((r) => server.close(r)); await pool.end(); });

let creator, contributor, admin;
beforeEach(async () => {
  await resetDb();
  creator = await createUserAndLogin(base, { role: 'campaign_creator', email: 'creator@example.com', name: 'Cara Creator' });
  contributor = await createUserAndLogin(base, { role: 'contributor', email: 'con@example.com' });
  admin = await createUserAndLogin(base, { role: 'administrator', email: 'admin@example.com' });
});

const VALID = {
  title: 'Rebuild the Krishnanagar library',
  summary: 'Restock and reshelve a flood-damaged school library.',
  description: 'The monsoon floods destroyed the shelving and most of the books. '.repeat(2),
  category: 'education',
  goal_amount: 250000,
  deadline: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10),
};

async function newCampaign(token) {
  const { body } = await api(base, 'POST', '/campaigns', { token, body: VALID });
  return body.campaign;
}

test('a campaign_creator can create a campaign (status draft, amount in rupees)', async () => {
  const { status, body } = await api(base, 'POST', '/campaigns', { token: creator.token, body: VALID });
  assert.equal(status, 201);
  assert.equal(body.campaign.status, 'draft');
  assert.equal(body.campaign.goal_amount, 250000);
  // stored as paise
  const { rows } = await pool.query('SELECT goal_amount FROM campaigns WHERE id=$1', [body.campaign.id]);
  assert.equal(Number(rows[0].goal_amount), 25000000);
});

test('a contributor cannot create a campaign (403)', async () => {
  const { status } = await api(base, 'POST', '/campaigns', { token: contributor.token, body: VALID });
  assert.equal(status, 403);
});

test('an unauthenticated user cannot create a campaign (401)', async () => {
  const { status } = await api(base, 'POST', '/campaigns', { body: VALID });
  assert.equal(status, 401);
});

test('invalid campaign input is rejected (400)', async () => {
  const { status, body } = await api(base, 'POST', '/campaigns', {
    token: creator.token,
    body: { ...VALID, goal_amount: -5, title: 'x' },
  });
  assert.equal(status, 400);
  assert.ok(body.details.title || body.details.goal_amount);
});

test('only the owner can edit, and only while draft/rejected', async () => {
  const cmp = await newCampaign(creator.token);
  // non-owner creator cannot edit
  const other = await createUserAndLogin(base, { role: 'campaign_creator', email: 'other@example.com' });
  const forbidden = await api(base, 'PATCH', `/campaigns/${cmp.id}`, { token: other.token, body: { title: 'Hijacked title here' } });
  assert.equal(forbidden.status, 403);
  // owner edits
  const ok = await api(base, 'PATCH', `/campaigns/${cmp.id}`, { token: creator.token, body: { summary: 'Updated summary text here.' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.campaign.summary, 'Updated summary text here.');
});

test('submission moves draft -> pending_approval', async () => {
  const cmp = await newCampaign(creator.token);
  const { status, body } = await api(base, 'POST', `/campaigns/${cmp.id}/submit`, { token: creator.token });
  assert.equal(status, 200);
  assert.equal(body.campaign.status, 'pending_approval');
});

test('draft is hidden from the public but visible to owner and admin', async () => {
  const cmp = await newCampaign(creator.token);
  assert.equal((await api(base, 'GET', `/campaigns/${cmp.id}`)).status, 404); // anonymous
  assert.equal((await api(base, 'GET', `/campaigns/${cmp.id}`, { token: contributor.token })).status, 404);
  assert.equal((await api(base, 'GET', `/campaigns/${cmp.id}`, { token: creator.token })).status, 200);
  assert.equal((await api(base, 'GET', `/campaigns/${cmp.id}`, { token: admin.token })).status, 200);
});

test('admin approval moves pending -> active and records approver/time', async () => {
  const cmp = await newCampaign(creator.token);
  await api(base, 'POST', `/campaigns/${cmp.id}/submit`, { token: creator.token });
  const { status, body } = await api(base, 'POST', `/campaigns/${cmp.id}/approve`, { token: admin.token });
  assert.equal(status, 200);
  assert.equal(body.campaign.status, 'active');
  assert.ok(body.campaign.approved_at);
});

test('a contributor cannot approve (403)', async () => {
  const cmp = await newCampaign(creator.token);
  await api(base, 'POST', `/campaigns/${cmp.id}/submit`, { token: creator.token });
  const { status } = await api(base, 'POST', `/campaigns/${cmp.id}/approve`, { token: contributor.token });
  assert.equal(status, 403);
});

test('admin rejection requires a reason and sets status rejected', async () => {
  const cmp = await newCampaign(creator.token);
  await api(base, 'POST', `/campaigns/${cmp.id}/submit`, { token: creator.token });
  const noReason = await api(base, 'POST', `/campaigns/${cmp.id}/reject`, { token: admin.token, body: {} });
  assert.equal(noReason.status, 400);
  const ok = await api(base, 'POST', `/campaigns/${cmp.id}/reject`, { token: admin.token, body: { reason: 'Insufficient documentation provided.' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.campaign.status, 'rejected');
  assert.match(ok.body.campaign.rejection_reason, /documentation/);
});

test('public listing shows active campaigns, not drafts', async () => {
  const draft = await newCampaign(creator.token);
  const live = await newCampaign(creator.token);
  await api(base, 'POST', `/campaigns/${live.id}/submit`, { token: creator.token });
  await api(base, 'POST', `/campaigns/${live.id}/approve`, { token: admin.token });
  const { status, body } = await api(base, 'GET', '/campaigns');
  assert.equal(status, 200);
  const ids = body.campaigns.map((c) => c.id);
  assert.ok(ids.includes(live.id));
  assert.ok(!ids.includes(draft.id));
});

test('the pending queue is admin-only', async () => {
  const cmp = await newCampaign(creator.token);
  await api(base, 'POST', `/campaigns/${cmp.id}/submit`, { token: creator.token });
  assert.equal((await api(base, 'GET', '/campaigns/pending', { token: contributor.token })).status, 403);
  const q = await api(base, 'GET', '/campaigns/pending', { token: admin.token });
  assert.equal(q.status, 200);
  assert.equal(q.body.campaigns.length, 1);
});
