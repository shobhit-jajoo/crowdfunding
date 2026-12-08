// Import AFTER ./setup.js and BEFORE ./helpers.js. Starts a local fake of Razorpay's Orders API and
// points the app at it with sandbox-style test credentials. No network calls leave the machine.
import http from 'node:http';

export const RZP = { keyId: 'rzp_test_fake', keySecret: 'test_key_secret', webhookSecret: 'test_webhook_secret' };
export const fakeRazorpay = { orders: [], failNext: false };

let seq = 0;
export const razorpayServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const expectedAuth = `Basic ${Buffer.from(`${RZP.keyId}:${RZP.keySecret}`).toString('base64')}`;
    if (req.method !== 'POST' || req.url !== '/v1/orders' || req.headers.authorization !== expectedAuth) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { description: 'auth failed' } }));
    }
    if (fakeRazorpay.failNext) {
      fakeRazorpay.failNext = false;
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { description: 'simulated provider error' } }));
    }
    const input = JSON.parse(body);
    const order = { id: `order_test${++seq}`, entity: 'order', amount: input.amount, currency: input.currency, receipt: input.receipt, status: 'created' };
    fakeRazorpay.orders.push(order);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(order));
  });
});

await new Promise((r) => razorpayServer.listen(0, '127.0.0.1', r));
process.env.RAZORPAY_KEY_ID = RZP.keyId;
process.env.RAZORPAY_KEY_SECRET = RZP.keySecret;
process.env.RAZORPAY_WEBHOOK_SECRET = RZP.webhookSecret;
process.env.RAZORPAY_API_BASE = `http://127.0.0.1:${razorpayServer.address().port}`;
