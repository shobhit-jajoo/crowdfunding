import './setup.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Fake Cloudflare siteverify: token "good" passes, anything else fails; "down" mode returns 500.
let mode = 'up';
const seen = [];
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const p = new URLSearchParams(body);
    seen.push({ secret: p.get('secret'), response: p.get('response') });
    if (mode === 'down') { res.writeHead(500); return res.end('oops'); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: p.get('response') === 'good' }));
  });
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
process.env.TURNSTILE_SECRET_KEY = 'turnstile-test-secret';
process.env.TURNSTILE_VERIFY_URL = `http://127.0.0.1:${fake.address().port}/siteverify`;

const { startServer, api, resetDb, pool } = await import('./helpers.js');
let server, base;
before(async () => { ({ server, base } = startServer()); await resetDb(); });
after(async () => { await new Promise((r) => server.close(r)); await new Promise((r) => fake.close(r)); await pool.end(); });

const reg = (captcha_token, email) =>
  api(base, 'POST', '/auth/register', { body: { full_name: 'Bot Check', email, password: 'Tr1cky-Kestrel-42', captcha_token } });

test('register/login require a valid human-check token, verified server-side with the secret', async () => {
  const none = await reg(undefined, 'h1@example.com');
  assert.equal(none.status, 400);
  assert.equal(none.body.details.code, 'CAPTCHA_REQUIRED');
  assert.equal((await reg('bad', 'h2@example.com')).status, 400);
  assert.equal((await reg('good', 'h3@example.com')).status, 201);
  assert.equal(seen.at(-1).secret, 'turnstile-test-secret');
  const login = await api(base, 'POST', '/auth/login', { body: { email: 'h3@example.com', password: 'Tr1cky-Kestrel-42' } });
  assert.equal(login.status, 400, 'login also gated');
});

test('fails CLOSED when the verifier is unreachable/erroring', async () => {
  mode = 'down';
  assert.equal((await reg('good', 'h4@example.com')).status, 503);
  mode = 'up';
});
