// Webhook edge gateway: only signed POSTs to the single webhook route are forwarded.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const SECRET = 'gateway_test_secret_0123456789abcdef';
const GW_PORT = 4791;
const received = [];
let backend, gw;

before(async () => {
  backend = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => { received.push({ url: req.url, headers: req.headers, body }); res.end('{"ok":true}'); });
  });
  await new Promise((r) => backend.listen(0, '127.0.0.1', r));
  gw = spawn(process.execPath, ['scripts/webhook-gateway.js'], {
    env: {
      ...process.env,
      RAZORPAY_WEBHOOK_SECRET: SECRET,
      WEBHOOK_GATEWAY_PORT: String(GW_PORT),
      BACKEND_URL: `http://127.0.0.1:${backend.address().port}`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    gw.stdout.on('data', (d) => { if (String(d).includes('webhook gateway on')) resolve(); });
    gw.on('exit', (code) => reject(new Error(`gateway exited ${code}`)));
  });
});
after(async () => { gw.kill(); await new Promise((r) => backend.close(r)); });

const url = (p) => `http://127.0.0.1:${GW_PORT}${p}`;
const sign = (raw) => crypto.createHmac('sha256', SECRET).update(raw).digest('hex');

test('everything except POST /api/payments/webhook is 404 and never reaches the backend', async () => {
  for (const [method, p] of [['GET', '/api/payments/webhook'], ['POST', '/api/auth/login'], ['GET', '/api/healthz'], ['POST', '/']]) {
    const r = await fetch(url(p), { method, headers: { 'Content-Type': 'application/json' }, body: method === 'POST' ? '{}' : undefined });
    assert.equal(r.status, 404, `${method} ${p}`);
  }
  assert.equal(received.length, 0);
});

test('unsigned or wrongly signed webhooks are rejected at the edge', async () => {
  const raw = '{"event":"payment.captured"}';
  const h = { 'Content-Type': 'application/json', 'X-Razorpay-Event-Id': 'evt_1' };
  assert.equal((await fetch(url('/api/payments/webhook'), { method: 'POST', headers: h, body: raw })).status, 401);
  assert.equal((await fetch(url('/api/payments/webhook'), { method: 'POST', headers: { ...h, 'X-Razorpay-Signature': 'ab'.repeat(32) }, body: raw })).status, 401);
  assert.equal(received.length, 0);
});

test('oversized bodies and non-JSON content types are rejected', async () => {
  const big = JSON.stringify({ pad: 'x'.repeat(300 * 1024) });
  assert.equal((await fetch(url('/api/payments/webhook'), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sign(big) }, body: big })).status, 413);
  assert.equal((await fetch(url('/api/payments/webhook'), { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'hi' })).status, 415);
  assert.equal(received.length, 0);
});

test('a correctly signed webhook is forwarded byte-for-byte with only the needed headers', async () => {
  const raw = '{"event":"payment.captured","payload":{}}';
  const r = await fetch(url('/api/payments/webhook'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': sign(raw), 'X-Razorpay-Event-Id': 'evt_ok', Cookie: 'ft_refresh=steal' },
    body: raw,
  });
  assert.equal(r.status, 200);
  assert.equal(received.length, 1);
  assert.equal(received[0].url, '/api/payments/webhook');
  assert.equal(received[0].body, raw);
  assert.equal(received[0].headers['x-razorpay-event-id'], 'evt_ok');
  assert.equal(received[0].headers.cookie, undefined, 'client cookies are not forwarded');
});
