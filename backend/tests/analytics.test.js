// Chart data: per-campaign funding history (public for visible campaigns) and the platform overview
// (administrators and auditors only). Rows are inserted directly so the dates are controlled.
import './setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const { startServer, api, resetDb, createUserAndLogin, pool } = await import('./helpers.js');

let server, base, creator, donor, admin, auditor;
before(() => { ({ server, base } = startServer()); });
after(async () => { await new Promise((r) => server.close(r)); await pool.end(); });

async function campaign(status, createdDaysAgo = 5, category = 'medical') {
  const { rows: [c] } = await pool.query(
    `INSERT INTO campaigns (creator_id, title, summary, description, category, goal_amount, status, deadline, created_at)
     VALUES ($1, 'Analytics test campaign', 'Summary text here', 'Description text', $2, 1000000, $3,
             current_date + 30, now() - make_interval(days => $4)) RETURNING id`,
    [creator.user.id, category, status, createdDaysAgo],
  );
  return c.id;
}
async function donation(campaignId, rupees, daysAgo, status = 'captured') {
  await pool.query(
    `INSERT INTO donations (campaign_id, donor_id, amount, status, captured_at, refunded_at, refund_reason)
     VALUES ($1, $2, $3, $4::donation_status, now() - make_interval(days => $5),
             CASE WHEN $4::text = 'refunded' THEN now() ELSE NULL END,
             CASE WHEN $4::text = 'refunded' THEN 'Test refund reason' ELSE NULL END)`,
    [campaignId, donor.user.id, rupees * 100, status, daysAgo],
  );
}

beforeEach(async () => {
  await resetDb();
  creator = await createUserAndLogin(base, { role: 'campaign_creator', email: 'an-creator@example.com' });
  donor = await createUserAndLogin(base, { role: 'contributor', email: 'an-donor@example.com' });
  admin = await createUserAndLogin(base, { role: 'administrator', email: 'an-admin@example.com' });
  auditor = await createUserAndLogin(base, { role: 'auditor', email: 'an-auditor@example.com' });
});

test('campaign history: one point per day, cumulative, refunds excluded, no donor data', async () => {
  const id = await campaign('active', 4);
  await donation(id, 500, 3);
  await donation(id, 250, 3);
  await donation(id, 1000, 1);
  await donation(id, 9999, 2, 'refunded');

  const r = await api(base, 'GET', `/campaigns/${id}/analytics`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.goal, 10000);
  const pts = r.body.points;
  assert.equal(pts.length, 5, 'creation day through today');
  assert.match(pts[0].date, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(pts.map((p) => p.raised), [0, 750, 750, 1750, 1750]);
  assert.deepEqual(pts.map((p) => p.donations), [0, 2, 0, 1, 0]);
  assert.ok(pts.every((p) => p.released === 0));
  assert.ok(!JSON.stringify(r.body).includes(donor.user.id), 'no donor identifiers');
});

test('campaign history: a draft is visible only to its owner and staff', async () => {
  const id = await campaign('draft', 1);
  assert.equal((await api(base, 'GET', `/campaigns/${id}/analytics`)).status, 404);
  assert.equal((await api(base, 'GET', `/campaigns/${id}/analytics`, { token: donor.token })).status, 404);
  assert.equal((await api(base, 'GET', `/campaigns/${id}/analytics`, { token: creator.token })).status, 200);
  assert.equal((await api(base, 'GET', `/campaigns/${id}/analytics`, { token: auditor.token })).status, 200);
  assert.equal((await api(base, 'GET', '/campaigns/not-a-uuid/analytics')).status, 400);
});

test('platform overview: staff only, window respected, zero-filled days', async () => {
  const a = await campaign('active', 60, 'medical');
  const b = await campaign('active', 60, 'education');
  await donation(a, 300, 0);
  await donation(b, 200, 2);
  await donation(a, 700, 40); // outside a 30-day window
  await donation(b, 50, 1, 'refunded');

  assert.equal((await api(base, 'GET', '/admin/analytics', { token: donor.token })).status, 403);
  assert.equal((await api(base, 'GET', '/admin/analytics', { token: creator.token })).status, 403);
  assert.equal((await api(base, 'GET', '/admin/analytics?days=3', { token: admin.token })).status, 400);

  const r = await api(base, 'GET', '/admin/analytics?days=30', { token: auditor.token });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.daily.length, 30);
  assert.equal(r.body.daily.at(-1).amount, 300);
  assert.equal(r.body.totals.raised, 500);
  assert.equal(r.body.totals.donations, 2);
  assert.equal(r.body.totals.donors, 1);
  assert.equal(r.body.totals.refunded, 50);
  assert.deepEqual(r.body.by_category.map((c) => [c.category, c.amount]), [['medical', 300], ['education', 200]]);
  assert.deepEqual(r.body.campaigns_by_status, [{ status: 'active', count: 2 }]);

  const wide = await api(base, 'GET', '/admin/analytics?days=90', { token: admin.token });
  assert.equal(wide.body.totals.raised, 1200);
});
