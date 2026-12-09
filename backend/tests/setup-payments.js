// Import AFTER ./setup.js and load helpers with a dynamic import afterwards. Starts a local fake of the
// Razorpay REST API (orders, order payments, payment capture) and points the app at it with
// sandbox-style test credentials. No network calls leave the machine.
import http from 'node:http';

export const RZP = { keyId: 'rzp_test_fake', keySecret: 'test_key_secret', webhookSecret: 'test_webhook_secret' };
// payments: { [orderId]: [{ id, order_id, amount, currency, status }] } — tests script what Razorpay "knows".
export const fakeRazorpay = { orders: [], payments: {}, captures: [], refunds: {}, refundCalls: 0, failNext: false };

let seq = 0;
const send = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

export const razorpayServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const expectedAuth = `Basic ${Buffer.from(`${RZP.keyId}:${RZP.keySecret}`).toString('base64')}`;
    if (req.headers.authorization !== expectedAuth) return send(res, 401, { error: { description: 'auth failed' } });

    if (req.method === 'POST' && req.url === '/v1/orders') {
      if (fakeRazorpay.failNext) {
        fakeRazorpay.failNext = false;
        return send(res, 400, { error: { description: 'simulated provider error' } });
      }
      const input = JSON.parse(body);
      const order = { id: `order_test${++seq}`, entity: 'order', amount: input.amount, currency: input.currency, receipt: input.receipt, status: 'created' };
      fakeRazorpay.orders.push(order);
      return send(res, 200, order);
    }
    let m = /^\/v1\/orders\/(order_[A-Za-z0-9]+)\/payments$/.exec(req.url);
    if (req.method === 'GET' && m) {
      const items = fakeRazorpay.payments[m[1]] || [];
      return send(res, 200, { entity: 'collection', count: items.length, items });
    }
    m = /^\/v1\/payments\/(pay_[A-Za-z0-9]+)\/capture$/.exec(req.url);
    if (req.method === 'POST' && m) {
      const p = Object.values(fakeRazorpay.payments).flat().find((x) => x.id === m[1]);
      const input = JSON.parse(body);
      if (!p || p.status !== 'authorized' || p.amount !== input.amount) return send(res, 400, { error: { description: 'cannot capture' } });
      p.status = 'captured';
      fakeRazorpay.captures.push(p.id);
      return send(res, 200, p);
    }
    m = /^\/v1\/payments\/(pay_[A-Za-z0-9]+)\/refund$/.exec(req.url);
    if (req.method === 'POST' && m) {
      fakeRazorpay.refundCalls += 1;
      const key = req.headers['x-refund-idempotency'];
      if (key && fakeRazorpay.refunds[key]) return send(res, 200, fakeRazorpay.refunds[key]); // same refund, not a second one
      const p = Object.values(fakeRazorpay.payments).flat().find((x) => x.id === m[1]);
      const input = JSON.parse(body);
      if (fakeRazorpay.failNext) { fakeRazorpay.failNext = false; return send(res, 400, { error: { description: 'simulated refund error' } }); }
      if (!p || p.status !== 'captured' || input.amount > p.amount) return send(res, 400, { error: { description: 'cannot refund' } });
      const rf = { id: `rfnd_test${++seq}`, entity: 'refund', payment_id: p.id, amount: input.amount, currency: 'INR', status: 'processed' };
      p.status = 'refunded';
      if (key) fakeRazorpay.refunds[key] = rf;
      return send(res, 200, rf);
    }
    return send(res, 404, { error: { description: 'not found' } });
  });
});

await new Promise((r) => razorpayServer.listen(0, '127.0.0.1', r));
process.env.RAZORPAY_KEY_ID = RZP.keyId;
process.env.RAZORPAY_KEY_SECRET = RZP.keySecret;
process.env.RAZORPAY_WEBHOOK_SECRET = RZP.webhookSecret;
process.env.RAZORPAY_API_BASE = `http://127.0.0.1:${razorpayServer.address().port}`;
