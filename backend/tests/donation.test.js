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
  fakeRazorpay.payments = {};
  fakeRazorpay.captures.length = 0;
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

// ------------------------------------------------------------------ transaction integrity

const capture = async (amount = 500, pay = `pay_${Math.random().toString(36).slice(2, 10)}`) => {
  const { body } = await donate({ amount });
  await api(base, 'POST', '/donations/verify', {
    body: { razorpay_order_id: body.order.id, razorpay_payment_id: pay, razorpay_signature: checkoutSig(body.order.id, pay) },
  });
  return body;
};

test('capture writes exactly one append-only ledger entry; reconciliation passes, then catches tampering', async () => {
  const d = await capture(500);
  const { rows } = await pool.query('SELECT amount, entry_type, entry_hash FROM ledger_entries WHERE donation_id=$1', [d.donation_id]);
  assert.equal(rows.length, 1);
  assert.equal(Number(rows[0].amount), 50000);
  await assert.rejects(pool.query('UPDATE ledger_entries SET amount = 1'), /append-only/);
  await assert.rejects(pool.query('DELETE FROM ledger_entries'), /append-only/);

  const ok = await api(base, 'GET', '/admin/reconcile', { token: admin.token });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
  assert.equal(ok.body.ledger_chain.ok, true);

  await pool.query('UPDATE campaigns SET raised_amount = raised_amount + 99900 WHERE id=$1', [campaign.id]); // silent DB edit
  const bad = await api(base, 'GET', '/admin/reconcile', { token: admin.token });
  assert.equal(bad.body.ok, false);
  assert.equal(bad.body.mismatches[0].raised_paise, 149900);
  assert.equal(bad.body.mismatches[0].ledger_paise, 50000);
});

test('Idempotency-Key: a retried donation request returns the same order, a reused key with a new body is 422', async () => {
  const headers = (key) => ({ Authorization: `Bearer ${donor.token}`, 'Content-Type': 'application/json', 'Idempotency-Key': key });
  const post = (key, body) => fetch(`${base}/campaigns/${campaign.id}/donations`, { method: 'POST', headers: headers(key), body: JSON.stringify(body) });
  const a = await post('dbl-click-0001', { amount: 700 });
  const b = await post('dbl-click-0001', { amount: 700 });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  assert.equal(b.headers.get('idempotent-replayed'), 'true');
  assert.equal((await a.json()).order.id, (await b.json()).order.id);
  assert.equal(fakeRazorpay.orders.length, 1, 'only one order created at the provider');
  assert.equal((await post('dbl-click-0001', { amount: 900 })).status, 422);
});

test('fraud controls: amount cap, large-amount review flag, per-donor velocity', async () => {
  assert.equal((await donate({ amount: 500001 })).status, 400);
  const big = await donate({ amount: 150000 });
  assert.equal(big.status, 201);
  const { rows } = await pool.query('SELECT risk_flags FROM donations WHERE id=$1', [big.body.donation_id]);
  assert.deepEqual(rows[0].risk_flags, ['large_amount']);
  const flagged = await api(base, 'GET', '/admin/donations/flagged', { token: admin.token });
  assert.equal(flagged.body.donations.length, 1);
  for (let i = 0; i < 8; i++) await donate({ amount: 100 }); // 9 attempts so far in this hour
  assert.equal((await donate({ amount: 100 })).status, 201, '10th attempt allowed');
  assert.equal((await donate({ amount: 100 })).status, 429, '11th attempt blocked');
});

test('oversight routes: auditors read-only, contributors and creators denied', async () => {
  const auditor = await createUserAndLogin(base, { role: 'auditor', email: 'auditor@example.com' });
  assert.equal((await api(base, 'GET', '/admin/reconcile', { token: auditor.token })).status, 200);
  assert.equal((await api(base, 'GET', '/admin/audit', { token: auditor.token })).status, 200);
  assert.equal((await api(base, 'GET', '/admin/audit/verify', { token: auditor.token })).body.ok, true);
  assert.equal((await api(base, 'GET', '/campaigns/pending', { token: auditor.token })).status, 403, 'auditor cannot act as admin');
  assert.equal((await api(base, 'POST', `/campaigns/${campaign.id}/reject`, { token: auditor.token, body: { reason: 'x'.repeat(20) } })).status, 403);
  for (const t of [donor.token, creator.token]) assert.equal((await api(base, 'GET', '/admin/audit', { token: t })).status, 403);
  assert.equal((await api(base, 'GET', '/admin/audit')).status, 401);
});

test('money and admin actions land in the audit trail', async () => {
  await capture(300);
  const { rows } = await pool.query('SELECT action FROM audit_log ORDER BY seq');
  const actions = rows.map((r) => r.action);
  for (const a of ['campaign.approve', 'donation.created', 'donation.captured']) assert.ok(actions.includes(a), a);
});

test('chain endpoints do not reveal that a draft campaign exists', async () => {
  const draft = (await api(base, 'POST', '/campaigns', { token: creator.token, body: CAMPAIGN })).body.campaign;
  assert.equal((await api(base, 'GET', `/campaigns/${draft.id}/chain`)).status, 404);
  assert.equal((await api(base, 'GET', `/campaigns/${draft.id}/verify`)).status, 404);
});

// ------------------------------------------------------------------ webhook-free payment sync

const age = (donationId, minutes) =>
  pool.query(`UPDATE donations SET created_at = now() - make_interval(mins => $2) WHERE id = $1`, [donationId, minutes]);

test('sync: a donor who paid but closed the tab is captured from Razorpay status (no webhook, no callback)', async () => {
  const { body } = await donate({ amount: 400 });
  fakeRazorpay.payments[body.order.id] = [{ id: 'pay_tabclosed', order_id: body.order.id, amount: 40000, currency: 'INR', status: 'captured' }];
  await age(body.donation_id, 5);
  const r = await api(base, 'POST', '/admin/payments/sync', { token: admin.token });
  assert.equal(r.status, 200);
  assert.equal(r.body.captured, 1);
  assert.equal(await raised(), 40000);
  assert.equal((await api(base, 'POST', '/admin/payments/sync', { token: admin.token })).body.captured, 0, 'idempotent');
  const { rows } = await pool.query("SELECT count(*)::int n FROM ledger_entries WHERE donation_id=$1", [body.donation_id]);
  assert.equal(rows[0].n, 1);
});

test('sync: authorized-only payments are captured at Razorpay first; amount mismatches are not credited', async () => {
  const a = (await donate({ amount: 250 })).body;
  fakeRazorpay.payments[a.order.id] = [{ id: 'pay_authonly', order_id: a.order.id, amount: 25000, currency: 'INR', status: 'authorized' }];
  const b = (await donate({ amount: 300 })).body;
  fakeRazorpay.payments[b.order.id] = [{ id: 'pay_wrongamt', order_id: b.order.id, amount: 100, currency: 'INR', status: 'captured' }];
  const r = await api(base, 'POST', '/admin/payments/sync', { token: admin.token });
  assert.equal(r.body.captured, 1);
  assert.deepEqual(fakeRazorpay.captures, ['pay_authonly']);
  assert.equal(await raised(), 25000, 'only the matching payment counts');
});

test('sync: payments that all failed are marked failed after 30 minutes; recent ones stay pending', async () => {
  const d = (await donate({ amount: 200 })).body;
  fakeRazorpay.payments[d.order.id] = [{ id: 'pay_f1', order_id: d.order.id, amount: 20000, currency: 'INR', status: 'failed' }];
  assert.equal((await api(base, 'POST', '/admin/payments/sync', { token: admin.token })).body.pending, 1);
  await age(d.donation_id, 31);
  assert.equal((await api(base, 'POST', '/admin/payments/sync', { token: admin.token })).body.failed, 1);
  const { rows } = await pool.query('SELECT status FROM donations WHERE id=$1', [d.donation_id]);
  assert.equal(rows[0].status, 'failed');
});

test('checkout callback captures an authorized-only payment at Razorpay; sync is admin-only', async () => {
  const { body } = await donate({ amount: 150 });
  fakeRazorpay.payments[body.order.id] = [{ id: 'pay_cb', order_id: body.order.id, amount: 15000, currency: 'INR', status: 'authorized' }];
  const v = await api(base, 'POST', '/donations/verify', {
    body: { razorpay_order_id: body.order.id, razorpay_payment_id: 'pay_cb', razorpay_signature: checkoutSig(body.order.id, 'pay_cb') },
  });
  assert.equal(v.status, 200);
  assert.deepEqual(fakeRazorpay.captures, ['pay_cb']);
  const auditor = await createUserAndLogin(base, { role: 'auditor', email: 'sync-auditor@example.com' });
  assert.equal((await api(base, 'POST', '/admin/payments/sync', { token: auditor.token })).status, 403);
  assert.equal((await api(base, 'POST', '/admin/payments/sync', { token: donor.token })).status, 403);
});

// ------------------------------------------------------------------ signed receipts (Ed25519)

test('capture returns an Ed25519-signed receipt that verifies offline with the published key', async () => {
  const { body } = await donate({ amount: 750 });
  const v = await api(base, 'POST', '/donations/verify', {
    body: { razorpay_order_id: body.order.id, razorpay_payment_id: 'pay_rcpt', razorpay_signature: checkoutSig(body.order.id, 'pay_rcpt') },
  });
  const { receipt, signature } = v.body.receipt;
  assert.equal(receipt.amount, '750.00');
  assert.equal(receipt.payment_reference, 'pay_rcpt');
  assert.match(receipt.proof_sha256, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(receipt).includes('donor@example.com'), 'no donor PII on the receipt');

  // Offline: only the public key + canonical JSON, no API call.
  const keys = (await api(base, 'GET', '/keys')).body.keys;
  const pub = crypto.createPublicKey(keys[0].public_key_pem);
  const { canonicalize } = await import('../src/utils/crypto.js');
  assert.equal(signature.kid, keys[0].kid);
  assert.ok(crypto.verify(null, Buffer.from(canonicalize(receipt)), pub, Buffer.from(signature.signature, 'base64url')));
  assert.ok(!crypto.verify(null, Buffer.from(canonicalize({ ...receipt, amount_paise: 7500000 })), pub, Buffer.from(signature.signature, 'base64url')));

  // Online check also confirms it still matches the record.
  const ok = await api(base, 'POST', '/verify/receipt', { body: { receipt, signature } });
  assert.equal(ok.body.valid, true);
  const forged = await api(base, 'POST', '/verify/receipt', { body: { receipt: { ...receipt, amount: '75000.00', amount_paise: 7500000 }, signature } });
  assert.equal(forged.body.signature_valid, false);
  await pool.query('UPDATE donations SET amount = 1 WHERE id=$1', [receipt.donation_id]);
  const drift = await api(base, 'POST', '/verify/receipt', { body: { receipt, signature } });
  assert.equal(drift.body.signature_valid, true);
  assert.equal(drift.body.record_matches, false, 'record changed after issue is detected');
});

test('receipts can be re-fetched only by the donor or staff', async () => {
  const d = await capture(200);
  assert.equal((await api(base, 'GET', `/donations/${d.donation_id}/receipt`, { token: donor.token })).status, 200);
  assert.equal((await api(base, 'GET', `/donations/${d.donation_id}/receipt`, { token: admin.token })).status, 200);
  assert.equal((await api(base, 'GET', `/donations/${d.donation_id}/receipt`, { token: creator.token })).status, 404);
  assert.equal((await api(base, 'GET', `/donations/${d.donation_id}/receipt`)).status, 401);
});

// ------------------------------------------------------------------ Merkle batching

test('Merkle batch: captured donations are batched once; each gets a verifiable inclusion proof', async () => {
  const ds = [];
  for (const amt of [100, 200, 300]) ds.push(await capture(amt));
  const pending = await donate({ amount: 50 }); // not captured → must not be batched
  assert.equal((await api(base, 'GET', `/donations/${ds[0].donation_id}/merkle-proof`)).status, 404, 'not batched yet');

  const b = await api(base, 'POST', '/admin/merkle/batch', { token: admin.token });
  assert.equal(b.status, 200);
  assert.equal(b.body.created, true);
  assert.equal(b.body.batch.leaf_count, 3);
  assert.equal(b.body.batch.chain.status, 'pending', 'Fabric disabled in tests → root anchoring pending');
  assert.equal((await api(base, 'POST', '/admin/merkle/batch', { token: admin.token })).body.created, false, 'nothing new to batch');

  const { verifyProof } = await import('../src/utils/merkle.js');
  for (const d of ds) {
    const p = (await api(base, 'GET', `/donations/${d.donation_id}/merkle-proof`)).body;
    assert.equal(p.proof_valid, true);
    assert.equal(p.root, b.body.batch.root);
    assert.ok(verifyProof(p.leaf_hash, p.proof, p.root), 'independently recomputable');
    assert.equal(p.verified_on_chain, false, 'never claims on-chain without a live ledger read');
  }
  const { rows } = await pool.query('SELECT 1 FROM merkle_leaves WHERE donation_id=$1', [pending.body.donation_id]);
  assert.equal(rows.length, 0);
  await assert.rejects(pool.query("UPDATE merkle_leaves SET leaf_hash = repeat('a', 64)"), /append-only/);
  assert.equal((await api(base, 'POST', '/admin/merkle/batch', { token: donor.token })).status, 403);
});
