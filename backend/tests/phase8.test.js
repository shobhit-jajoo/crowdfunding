// Phase 8: refunds, privacy (export + account deletion) and the security-review fixes.
import './setup.js';
import { RZP, fakeRazorpay, razorpayServer } from './setup-payments.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';

const { startServer, api, resetDb, createUserAndLogin, pool, TEST_PASSWORD, nextCode } = await import('./helpers.js');

let server, base;
before(() => { ({ server, base } = startServer()); });
after(async () => {
  await new Promise((r) => server.close(r));
  await new Promise((r) => razorpayServer.close(r));
  await pool.end();
  fs.rmSync(process.env.DOCS_LOCAL_DIR, { recursive: true, force: true });
});

const CAMPAIGN = {
  title: 'Clean drinking water for Raipur ward 7',
  summary: 'A community filtration unit for four hundred families.',
  description: 'Ward 7 relies on a contaminated borewell. We will install and maintain a filtration unit. '.repeat(2),
  category: 'community',
  goal_amount: 10000,
  deadline: new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10),
};
const sig = (o, p) => crypto.createHmac('sha256', RZP.keySecret).update(`${o}|${p}`).digest('hex');

let creator, donor, admin, admin2, auditor, campaign, milestone;

async function stepUp(u) {
  await pool.query('UPDATE users SET mfa_last_step = NULL WHERE id = $1', [u.user.id]);
  const r = await api(base, 'POST', '/auth/reauth', { token: u.token, body: { password: TEST_PASSWORD, ...(u.secret ? { code: nextCode(u.secret) } : {}) } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

let paySeq = 0;
/** A real checkout through the API (order -> signed callback); the fake Razorpay knows the payment. */
async function donate(rupees, token = donor.token, message = undefined) {
  const { body } = await api(base, 'POST', `/campaigns/${campaign.id}/donations`, { token, body: { amount: rupees, message } });
  const pid = `pay_p8x${++paySeq}`;
  fakeRazorpay.payments[body.order.id] = [{ id: pid, order_id: body.order.id, amount: rupees * 100, currency: 'INR', status: 'captured' }];
  const v = await api(base, 'POST', '/donations/verify', { body: { razorpay_order_id: body.order.id, razorpay_payment_id: pid, razorpay_signature: sig(body.order.id, pid) } });
  assert.equal(v.status, 200);
  return v.body;
}
const raised = async () => Number((await pool.query('SELECT raised_amount FROM campaigns WHERE id=$1', [campaign.id])).rows[0].raised_amount);
const refund = (id, token = admin.token, reason = 'Donor asked for a refund by email.') =>
  api(base, 'POST', `/admin/donations/${id}/refund`, { token, body: { reason } });

beforeEach(async () => {
  await resetDb();
  fakeRazorpay.payments = {};
  fakeRazorpay.refunds = {};
  creator = await createUserAndLogin(base, { role: 'campaign_creator', email: 'p8-creator@example.com' });
  donor = await createUserAndLogin(base, { role: 'contributor', email: 'p8-donor@example.com', name: 'Asha Donor' });
  admin = await createUserAndLogin(base, { role: 'administrator', email: 'p8-admin@example.com' });
  admin2 = await createUserAndLogin(base, { role: 'administrator', email: 'p8-admin2@example.com' });
  auditor = await createUserAndLogin(base, { role: 'auditor', email: 'p8-auditor@example.com' });
  campaign = (await api(base, 'POST', '/campaigns', { token: creator.token, body: CAMPAIGN })).body.campaign;
  milestone = (await api(base, 'POST', `/campaigns/${campaign.id}/milestones`, { token: creator.token, body: { title: 'Install the unit', target_amount: 10000 } })).body.milestone;
  await api(base, 'POST', `/campaigns/${campaign.id}/submit`, { token: creator.token });
  await api(base, 'POST', `/campaigns/${campaign.id}/approve`, { token: admin.token });
});

test('refund: admin + step-up, money and ledger move back, reconcile stays clean, no double refund', async () => {
  const d = await donate(3000);
  const id = d.donation.id;
  assert.equal(await raised(), 300000);
  assert.equal((await refund(id, auditor.token)).status, 403, 'auditors are read-only');
  assert.equal((await refund(id, creator.token)).status, 403);
  const noStep = await refund(id);
  assert.equal(noStep.status, 403);
  assert.equal(noStep.body.details?.code, 'REAUTH_REQUIRED');
  await stepUp(admin);
  assert.equal((await refund(id, admin.token, 'no')).status, 400, 'a reason is required');

  const r = await refund(id);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.refund.status, 'refunded');
  assert.match(r.body.refund.refund_id, /^rfnd_/);
  assert.equal(await raised(), 0);
  const { rows: led } = await pool.query("SELECT amount, provider_ref FROM ledger_entries WHERE entry_type='donation_refunded'");
  assert.deepEqual(led.map((l) => Number(l.amount)), [-300000]);
  assert.equal((await refund(id)).status, 409, 'already refunded');

  const rec = await api(base, 'GET', '/admin/reconcile', { token: auditor.token });
  assert.equal(rec.body.ok, true, JSON.stringify(rec.body.mismatches));

  // the donor's signed receipt now honestly reports the refund
  const receipt = d.receipt;
  const v = await api(base, 'POST', '/verify/receipt', { body: receipt });
  assert.equal(v.body.signature_valid, true);
  assert.equal(v.body.record_matches, false);
  assert.equal(v.body.donation_status, 'refunded');
  const pub = await api(base, 'GET', `/campaigns/${campaign.id}/donations`);
  assert.equal(pub.body.donations.length, 0, 'refunded donations leave the public list');
});

test('refund: a provider retry returns the same refund (idempotency key = donation id)', async () => {
  const d = await donate(1000);
  // Simulate "Razorpay refunded but our database step failed": the provider already holds the refund.
  fakeRazorpay.refunds[d.donation.id] = { id: 'rfnd_earlier1', entity: 'refund', payment_id: `pay_p8x${paySeq}`, amount: 100000, currency: 'INR', status: 'processed' };
  await stepUp(admin);
  const r = await refund(d.donation.id);
  assert.equal(r.status, 200);
  assert.equal(r.body.refund.refund_id, 'rfnd_earlier1', 'booked against the existing refund, not a second one');
});

test('refund is refused when the money is already paid out or awaiting payout', async () => {
  const d1 = await donate(6000);
  await donate(4000);
  await pool.query("UPDATE milestones SET status='approved' WHERE id=$1", [milestone.id]);
  await stepUp(admin);
  const rel = await api(base, 'POST', `/campaigns/${campaign.id}/milestones/${milestone.id}/release`, { token: admin.token, body: { amount: 10000, method: 'bank_transfer', reference: 'UTR-P8-000777' } });
  assert.equal(rel.status, 201);
  const r = await refund(d1.donation.id);
  assert.equal(r.status, 409);
  assert.match(r.body.error, /paid out/);
  assert.equal(await raised(), 1000000, 'nothing changed');
});

test('review fix P8-1: one payout reference cannot back two releases', async () => {
  const other = (await api(base, 'POST', '/campaigns', { token: creator.token, body: { ...CAMPAIGN, title: 'Second water point for ward 8' } })).body.campaign;
  const m2 = (await api(base, 'POST', `/campaigns/${other.id}/milestones`, { token: creator.token, body: { title: 'Install', target_amount: 10000 } })).body.milestone;
  await api(base, 'POST', `/campaigns/${other.id}/submit`, { token: creator.token });
  await api(base, 'POST', `/campaigns/${other.id}/approve`, { token: admin.token });
  await donate(10000);
  await pool.query("UPDATE campaigns SET raised_amount = 1000000 WHERE id=$1", [other.id]);
  await pool.query("UPDATE milestones SET status='approved' WHERE id IN ($1,$2)", [milestone.id, m2.id]);
  await stepUp(admin);
  const first = await api(base, 'POST', `/campaigns/${campaign.id}/milestones/${milestone.id}/release`, { token: admin.token, body: { amount: 10000, method: 'bank_transfer', reference: 'UTR-SAME-0001' } });
  assert.equal(first.status, 201);
  const reuse = await api(base, 'POST', `/campaigns/${other.id}/milestones/${m2.id}/release`, { token: admin.token, body: { amount: 10000, method: 'upi', reference: 'utr-same-0001' } });
  assert.equal(reuse.status, 409, 'same reference (case-insensitive) refused');
  assert.match(reuse.body.error, /already recorded/);
});

test('privacy: export contains my data and no secrets', async () => {
  await donate(500, donor.token, 'Stay strong!');
  const r = await api(base, 'GET', '/auth/me/export', { token: donor.token });
  assert.equal(r.status, 200);
  assert.equal(r.body.profile.email, 'p8-donor@example.com');
  assert.equal(r.body.donations.length, 1);
  assert.equal(r.body.donations[0].message, 'Stay strong!');
  assert.ok(r.body.activity.some((a) => a.action === 'auth.login'));
  const text = JSON.stringify(r.body);
  for (const secret of ['password_hash', 'mfa_secret', 'refresh_hash', 'recovery']) assert.ok(!text.includes(secret), secret);
  assert.equal((await api(base, 'GET', '/auth/me/export')).status, 401);
});

test('privacy: account deletion anonymises, needs step-up, and is refused while it would leave donors hanging', async () => {
  await donate(500, donor.token, 'From Asha with love');
  const del = (u, body = { confirm: 'DELETE' }) => api(base, 'POST', '/auth/me/delete', { token: u.token, body });

  assert.equal((await del(donor)).status, 403, 'step-up required');
  await stepUp(donor);
  assert.equal((await del(donor, { confirm: 'yes' })).status, 400, 'explicit confirmation');
  assert.equal((await del(donor)).status, 204);

  const { rows: [u] } = await pool.query('SELECT email, full_name, password_hash, is_active, deleted_at FROM users WHERE id=$1', [donor.user.id]);
  assert.match(u.email, /@deleted\.invalid$/);
  assert.equal(u.full_name, 'Deleted user');
  assert.equal(u.password_hash, null);
  assert.equal(u.is_active, false);
  assert.ok(u.deleted_at);
  assert.equal((await api(base, 'GET', '/auth/me', { token: donor.token })).status, 401, 'session gone');
  assert.equal((await api(base, 'POST', '/auth/login', { body: { email: 'p8-donor@example.com', password: TEST_PASSWORD } })).status, 401);
  const { rows: [d] } = await pool.query('SELECT is_anonymous, message, status FROM donations WHERE donor_id=$1', [donor.user.id]);
  assert.deepEqual([d.is_anonymous, d.message, d.status], [true, null, 'captured'], 'the money record stays, the person is gone');
  const rec = await api(base, 'GET', '/admin/reconcile', { token: auditor.token });
  assert.equal(rec.body.ok, true);

  await stepUp(creator);
  const c = await del(creator);
  assert.equal(c.status, 409, 'a creator with a live campaign cannot vanish');
  await stepUp(admin);
  assert.equal((await del(admin)).status, 403, 'staff are offboarded, not self-deleted');
});

test('review fix P8-2: evidence cannot be added once a milestone is submitted', async () => {
  await pool.query("UPDATE milestones SET status='submitted' WHERE id=$1", [milestone.id]);
  const form = new FormData();
  form.append('label', 'Late invoice');
  form.append('doc_type', 'invoice');
  form.append('file', new Blob([Buffer.from('%PDF-1.4\n%late\n%%EOF\n')], { type: 'application/pdf' }), 'late.pdf');
  const res = await fetch(`${base}/campaigns/${campaign.id}/milestones/${milestone.id}/evidence`, { method: 'POST', headers: { Authorization: `Bearer ${creator.token}` }, body: form });
  assert.equal(res.status, 409);
  const { rows } = await pool.query('SELECT count(*)::int n FROM documents WHERE milestone_id=$1', [milestone.id]);
  assert.equal(rows[0].n, 0);
});
