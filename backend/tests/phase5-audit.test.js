// Regression tests for the Phase 5 security-audit fixes (docs/SECURITY-AUDIT-PHASE5.md).
import './setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, resetDb, pool } from './helpers.js';

let server, base;
before(() => { ({ server, base } = startServer()); });
after(async () => { await new Promise((r) => server.close(r)); await pool.end(); });
beforeEach(resetDb);

test('F1: a client talking to Node directly cannot spoof its IP with X-Forwarded-For', async () => {
  await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.77' },
    body: JSON.stringify({ email: 'nobody@example.com', password: 'wrong-password-123' }),
  });
  const { rows } = await pool.query("SELECT host(ip_address) AS ip FROM audit_log WHERE action='auth.login_failed' ORDER BY seq DESC LIMIT 1");
  assert.ok(rows[0], 'the failed login was audited');
  assert.notEqual(rows[0].ip, '203.0.113.77', 'spoofed address must not be trusted');
  assert.match(rows[0].ip, /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/);
});

test('F4: checkout callback ids must match Razorpay formats (no path characters reach provider URLs)', async () => {
  const sig = 'ab'.repeat(32);
  const bad = [
    { razorpay_order_id: 'order_abc/../../v1/payments', razorpay_payment_id: 'pay_abc', razorpay_signature: sig },
    { razorpay_order_id: 'order_abc', razorpay_payment_id: 'pay_abc?x=1', razorpay_signature: sig },
    { razorpay_order_id: 'order_abc', razorpay_payment_id: 'pay_abc', razorpay_signature: 'not-hex' },
    { razorpay_order_id: 'abc', razorpay_payment_id: 'pay_abc', razorpay_signature: sig },
  ];
  for (const body of bad) {
    const r = await api(base, 'POST', '/donations/verify', { body });
    assert.equal(r.status, 400, JSON.stringify(body));
  }
});
