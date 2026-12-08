#!/usr/bin/env node
// Webhook edge gateway — the ONLY thing exposed through the public tunnel.
//
// Defense in depth: the tunnel never reaches the main API. This gateway accepts exactly one route
// (POST /api/payments/webhook), enforces size/time/rate limits, verifies the Razorpay HMAC itself,
// and only then forwards the exact bytes to the backend on localhost (which verifies again and
// de-duplicates by event id). Everything else gets a bare 404. No dependencies beyond Node.
//
// Usage: node scripts/webhook-gateway.js   (reads backend/.env)
//   WEBHOOK_GATEWAY_PORT (default 4001)  BACKEND_URL (default http://127.0.0.1:4000)
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env') });

const PORT = Number(process.env.WEBHOOK_GATEWAY_PORT || 4001);
const BACKEND = process.env.BACKEND_URL || 'http://127.0.0.1:4000';
const SECRET = process.env.RAZORPAY_WEBHOOK_SECRET;
const ROUTE = '/api/payments/webhook';
const MAX_BODY = 256 * 1024; // Razorpay payloads are a few KB
const RATE = { windowMs: 60_000, max: 120 };

if (!SECRET || SECRET.length < 20) {
  console.error('RAZORPAY_WEBHOOK_SECRET missing/too short in backend/.env — refusing to start.');
  process.exit(1);
}

const log = (msg) => console.log(`[${new Date().toISOString()}] ${msg}`);
let windowStart = Date.now();
let count = 0;

function deny(res, status = 404) {
  res.writeHead(status, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
  res.end(status === 404 ? 'Not found' : 'Rejected');
}

function validSignature(raw, sig) {
  if (typeof sig !== 'string' || !/^[0-9a-f]{64}$/i.test(sig)) return false;
  const expected = crypto.createHmac('sha256', SECRET).update(raw).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(sig, 'hex'));
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (req.method !== 'POST' || url !== ROUTE) return deny(res);

  if (Date.now() - windowStart > RATE.windowMs) { windowStart = Date.now(); count = 0; }
  if (++count > RATE.max) { log('rate limit exceeded'); return deny(res, 429); }

  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return deny(res, 415);
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > MAX_BODY) return deny(res, 413);

  const chunks = [];
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size > MAX_BODY) { deny(res, 413); req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', async () => {
    if (res.writableEnded) return;
    const raw = Buffer.concat(chunks);
    const sig = req.headers['x-razorpay-signature'];
    const eventId = req.headers['x-razorpay-event-id'];
    if (!validSignature(raw, sig) || typeof eventId !== 'string') {
      log(`rejected unsigned/invalid webhook from ${req.headers['cf-connecting-ip'] || req.socket.remoteAddress}`);
      return deny(res, 401);
    }
    try {
      const upstream = await fetch(`${BACKEND}${ROUTE}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Razorpay-Signature': sig,
          'X-Razorpay-Event-Id': eventId,
        },
        body: raw,
        signal: AbortSignal.timeout(15_000),
      });
      log(`forwarded event ${eventId} -> ${upstream.status}`);
      // Pass the status through so Razorpay retries on backend errors; never echo the backend body.
      res.writeHead(upstream.ok ? 200 : 502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ received: upstream.ok }));
    } catch (e) {
      log(`backend unreachable: ${e.message}`);
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ received: false }));
    }
  });
});

server.requestTimeout = 10_000;
server.headersTimeout = 5_000;
server.listen(PORT, '127.0.0.1', () => log(`webhook gateway on http://127.0.0.1:${PORT}${ROUTE} -> ${BACKEND}`));
