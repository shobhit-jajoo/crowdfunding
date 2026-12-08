import './setup.js';
import { RZP, fakeRazorpay, razorpayServer } from './setup-payments.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

// Dynamic import: setup-payments uses top-level await, which does NOT delay sibling static imports,
// so the app/config must be loaded only after the fake Razorpay env vars are in place.
const { startServer, api, resetDb, createUserAndLogin, pool } = await import('./helpers.js');

let server, base;
before(() => { ({ server, base } = startServer()); });
after(async () => {
  await new Promise((r) => server.close(r));
  await new Promise((r) => razorpayServer.close(r));
  await pool.end();
});

const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');
const checkoutSig = (orderId, paymentId) => hmac(RZP.keySecret, `${orderId}|${paymentId}`);

let evSeq = 0;
async function postWebhook(event, { signature, eventId = `evt_test_${++evSeq}` } = {}) {
  const raw = JSON.stringify(event);
  const res = await fetch(`${base}/payments/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Razorpay-Signature': signature ?? hmac(RZP.webhookSecret, raw),
      ...(eventId ? { 'X-Razorpay-Event-Id': eventId } : {}),
    },
    body: raw,
  });
  return { status: res.status, body: await res.json() };
}
const capturedEvent = (orderId, paymentId, amount, currency = 'INR') => ({
  event: 'payment.captured',
  payload: { payment: { entity: { id: paymentId, order_id: orderId, amount, currency, status: 'captured' } } },
});

const CAMPAIGN = {
  title: 'Solar lamps for Majuli schools',
  summary: 'Solar study lamps for children in flood-prone river-island villages.',
  description: 'Many homes lose power for weeks each monsoon; lamps keep evening study going. '.repeat(2),
  category: 'education',
  goal_amount: 100000,
  deadline: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10),
};

let creator, donor, admin, campaign;
beforeEach(async () => {
  await resetDb();
  fakeRazorpay.orders.length = 0;
  creator = await createUserAndLogin(base, { role: 'campaign_creator', email: 'creator@example.com' });
  donor = await createUserAndLogin(base, { role: 'contributor', email: 'donor@example.com', name: 'Dev Donor' });
  admin = await createUserAndLogin(base, { role: 'administrator', email: 'admin@example.com' });
  campaign = (await api(base, 'POST', '/campaigns', { token: creator.token, body: CAMPAIGN })).body.campaign;
  await api(base, 'POST', `/campaigns/${campaign.id}/submit`, { token: creator.token });
  await api(base, 'POST', `/campaigns/${campaign.id}/approve`, { token: admin.token });
});

const donate = (body = { amount: 500 }, token = donor.token) =>
  api(base, 'POST', `/campaigns/${campaign.id}/donations`, { token, body });
const raised = async () =>
  Number((await pool.query('SELECT raised_amount FROM campaigns WHERE id=$1', [campaign.id])).rows[0].raised_amount);

test('creating a donation creates a Razorpay order for the exact amount in paise', async () => {
  const { status, body } = await donate({ amount: 500, message: 'Good luck!' });
  assert.equal(status, 201);
  assert.equal(body.key_id, RZP.keyId);
  assert.equal(body.order.amount, 50000);
  assert.equal(body.order.currency, 'INR');
  assert.equal(fakeRazorpay.orders.at(-1).amount, 50000);
  const { rows } = await pool.query('SELECT status, amount, provider_order_id FROM donations WHERE id=$1', [body.donation_id]);
  assert.equal(rows[0].status, 'created');
  assert.equal(Number(rows[0].amount), 50000);
  assert.equal(rows[0].provider_order_id, body.order.id);
});

test('guests can donate; invalid amounts are rejected', async () => {
  assert.equal((await donate({ amount: 250 }, null)).status, 201);
  assert.equal((await donate({ amount: 0 })).status, 400);
  assert.equal((await donate({ amount: 10.5 })).status, 400);
});

test('donations are refused for non-active campaigns, own campaigns and bad ids', async () => {
  const draft = (await api(base, 'POST', '/campaigns', { token: creator.token, body: CAMPAIGN })).body.campaign;
  assert.equal((await api(base, 'POST', `/campaigns/${draft.id}/donations`, { token: donor.token, body: { amount: 100 } })).status, 409);
  assert.equal((await donate({ amount: 100 }, creator.token)).status, 403);
  assert.equal((await api(base, 'POST', '/campaigns/not-a-uuid/donations', { token: donor.token, body: { amount: 100 } })).status, 400);
});

test('a provider error surfaces as 502 and leaves no donation row', async () => {
  fakeRazorpay.failNext = true;
  assert.equal((await donate()).status, 502);
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM donations');
  assert.equal(rows[0].n, 0);
});

test('valid checkout signature captures once, updates the total and records a proof', async () => {
  const { body } = await donate({ amount: 500 });
  const orderId = body.order.id;
  const verify = { razorpay_order_id: orderId, razorpay_payment_id: 'pay_abc', razorpay_signature: checkoutSig(orderId, 'pay_abc') };
  const r1 = await api(base, 'POST', '/donations/verify', { body: verify });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.donation.status, 'captured');
  assert.equal(r1.body.donation.amount, 500);
  assert.equal(await raised(), 50000);
  // Replaying the same callback is a no-op (idempotent).
  assert.equal((await api(base, 'POST', '/donations/verify', { body: verify })).status, 200);
  assert.equal(await raised(), 50000, 'total not double-counted');
  const { rows } = await pool.query("SELECT commit_status FROM blockchain_records WHERE record_type='donation_proof'");
  assert.equal(rows.length, 1, 'exactly one proof');
  assert.equal(rows[0].commit_status, 'pending');
});

test('a forged checkout signature is rejected and does not alter the donation', async () => {
  const { body } = await donate();
  const forged = { razorpay_order_id: body.order.id, razorpay_payment_id: 'pay_x', razorpay_signature: 'ab'.repeat(32) };
  assert.equal((await api(base, 'POST', '/donations/verify', { body: forged })).status, 400);
  const notHex = { ...forged, razorpay_signature: 'zzz' };
  assert.equal((await api(base, 'POST', '/donations/verify', { body: notHex })).status, 400);
  const { rows } = await pool.query('SELECT status FROM donations WHERE id=$1', [body.donation_id]);
  assert.equal(rows[0].status, 'created', 'a forged callback cannot fail someone else\'s donation');
  assert.equal(await raised(), 0);
});

test('signed webhook captures; webhook + callback for the same payment count once', async () => {
  const { body } = await donate({ amount: 300 });
  const ev = capturedEvent(body.order.id, 'pay_wh1', 30000);
  const w = await postWebhook(ev);
  assert.equal(w.status, 200);
  assert.equal(w.body.handled, true);
  assert.equal(await raised(), 30000);
  // Razorpay retry + the browser callback arriving later.
  assert.equal((await postWebhook(ev)).status, 200);
  const verify = { razorpay_order_id: body.order.id, razorpay_payment_id: 'pay_wh1', razorpay_signature: checkoutSig(body.order.id, 'pay_wh1') };
  assert.equal((await api(base, 'POST', '/donations/verify', { body: verify })).status, 200);
  assert.equal(await raised(), 30000);
});

test('webhooks with a bad signature or a wrong amount do not capture', async () => {
  const { body } = await donate({ amount: 300 });
  assert.equal((await postWebhook(capturedEvent(body.order.id, 'pay_1', 30000), { signature: '00'.repeat(32) })).status, 400);
  const mismatch = await postWebhook(capturedEvent(body.order.id, 'pay_2', 100));
  assert.equal(mismatch.status, 200);
  assert.equal(mismatch.body.reason, 'amount_mismatch');
  const wrongCurrency = await postWebhook(capturedEvent(body.order.id, 'pay_3', 30000, 'USD'));
  assert.equal(wrongCurrency.body.reason, 'currency');
  assert.equal(await raised(), 0);
});

test('payment.failed webhook marks a pending donation failed', async () => {
  const { body } = await donate();
  const ev = { event: 'payment.failed', payload: { payment: { entity: { id: 'pay_f', order_id: body.order.id, amount: 50000, currency: 'INR' } } } };
  assert.equal((await postWebhook(ev)).status, 200);
  const { rows } = await pool.query('SELECT status FROM donations WHERE id=$1', [body.donation_id]);
  assert.equal(rows[0].status, 'failed');
});

test('public list respects anonymity; donor sees their own history', async () => {
  for (const [amount, anonymous, pay] of [[100, false, 'pay_a'], [200, true, 'pay_b']]) {
    const { body } = await donate({ amount, anonymous });
    await api(base, 'POST', '/donations/verify', {
      body: { razorpay_order_id: body.order.id, razorpay_payment_id: pay, razorpay_signature: checkoutSig(body.order.id, pay) },
    });
  }
  const list = (await api(base, 'GET', `/campaigns/${campaign.id}/donations`)).body.donations;
  assert.equal(list.length, 2);
  assert.equal(list.find((d) => d.amount === 100).donor_name, 'Dev Donor');
  assert.equal(list.find((d) => d.amount === 200).donor_name, null);
  const mine = await api(base, 'GET', '/donations/mine', { token: donor.token });
  assert.equal(mine.status, 200);
  assert.equal(mine.body.donations.length, 2);
  assert.equal((await api(base, 'GET', '/donations/mine')).status, 401);
});

test('proof endpoint matches at capture and detects later tampering', async () => {
  const { body } = await donate({ amount: 500 });
  await api(base, 'POST', '/donations/verify', {
    body: { razorpay_order_id: body.order.id, razorpay_payment_id: 'pay_p', razorpay_signature: checkoutSig(body.order.id, 'pay_p') },
  });
  const p1 = await api(base, 'GET', `/donations/${body.donation_id}/proof`);
  assert.equal(p1.status, 200);
  assert.equal(p1.body.matches_record, true);
  assert.match(p1.body.recorded_hash, /^[0-9a-f]{64}$/);
  await pool.query('UPDATE donations SET amount = 5000000 WHERE id=$1', [body.donation_id]);
  const p2 = await api(base, 'GET', `/donations/${body.donation_id}/proof`);
  assert.equal(p2.body.matches_record, false, 'tampered amount breaks the proof');
});

test('a webhook event id is processed once; replays are acknowledged but ignored', async () => {
  const { body } = await donate({ amount: 300 });
  const ev = capturedEvent(body.order.id, 'pay_dup', 30000);
  const first = await postWebhook(ev, { eventId: 'evt_same' });
  assert.equal(first.body.handled, true);
  const again = await postWebhook(ev, { eventId: 'evt_same' });
  assert.equal(again.status, 200);
  assert.equal(again.body.duplicate, true);
  assert.equal((await postWebhook(ev, { eventId: null })).status, 400, 'event id is required');
  const { rows } = await pool.query("SELECT result FROM webhook_events WHERE event_id='evt_same'");
  assert.equal(rows[0].result, 'handled');
});
