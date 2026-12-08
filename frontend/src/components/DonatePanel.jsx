import { useState } from 'react';
import { Heart, Loader2, CheckCircle2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { formatINR } from '../lib/format.js';
import { Button } from './ui/primitives.jsx';

const PRESETS = [250, 500, 1000, 2500];
const CHECKOUT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';

// Load Razorpay Checkout lazily, only when someone actually donates.
let checkoutPromise = null;
function loadCheckout() {
  if (window.Razorpay) return Promise.resolve(true);
  if (!checkoutPromise) {
    checkoutPromise = new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = CHECKOUT_SRC;
      s.async = true;
      s.onload = () => resolve(true);
      s.onerror = () => { checkoutPromise = null; resolve(false); };
      document.body.appendChild(s);
    });
  }
  return checkoutPromise;
}

/**
 * Donation flow: server creates the order → Razorpay Checkout (sandbox) collects payment →
 * server verifies the HMAC signature and captures. The UI only reports success once the
 * server has confirmed it; the webhook is the authoritative backstop.
 */
export default function DonatePanel({ campaign, user, onDonated }) {
  const [amount, setAmount] = useState(500);
  const [custom, setCustom] = useState('');
  const [message, setMessage] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [state, setState] = useState({ status: 'idle', msg: '' }); // idle | working | success | error

  const value = custom ? Number(custom) : amount;
  const valid = Number.isInteger(value) && value >= 1;

  async function donate(e) {
    e.preventDefault();
    if (!valid) return;
    setState({ status: 'working', msg: '' });
    try {
      const order = await api.post(`/campaigns/${campaign.id}/donations`, {
        amount: value,
        message: message.trim() || undefined,
        anonymous,
      });
      if (!(await loadCheckout())) throw new Error('Could not load the payment window. Check your connection.');

      const rzp = new window.Razorpay({
        key: order.key_id,
        order_id: order.order.id,
        amount: order.order.amount,
        currency: order.order.currency,
        name: 'FundTrace',
        description: campaign.title.slice(0, 250),
        prefill: user ? { name: user.full_name, email: user.email } : undefined,
        theme: { color: '#0f766e' },
        handler: async (resp) => {
          try {
            await api.post('/donations/verify', resp);
            setState({ status: 'success', msg: `Thank you! ${formatINR(value)} received and verified.` });
            setMessage('');
            onDonated?.();
          } catch (err) {
            setState({ status: 'error', msg: `Payment received but not yet confirmed: ${err.message}. It will be reconciled automatically.` });
          }
        },
        modal: { ondismiss: () => setState((s) => (s.status === 'working' ? { status: 'idle', msg: '' } : s)) },
      });
      rzp.on('payment.failed', (resp) => {
        setState({ status: 'error', msg: resp?.error?.description || 'Payment failed. No money was taken.' });
      });
      rzp.open();
    } catch (err) {
      setState({
        status: 'error',
        msg: err.status === 503 ? 'Donations are not enabled on this server yet.' : err.message,
      });
    }
  }

  if (state.status === 'success') {
    return (
      <div className="mt-5 rounded-xl bg-verify-50 p-4 text-sm text-verify">
        <p className="inline-flex items-center gap-2 font-medium"><CheckCircle2 size={16} /> {state.msg}</p>
        <button className="mt-2 underline" onClick={() => setState({ status: 'idle', msg: '' })}>Donate again</button>
      </div>
    );
  }

  return (
    <form onSubmit={donate} className="mt-5 space-y-3">
      <div className="grid grid-cols-4 gap-2">
        {PRESETS.map((p) => (
          <button
            type="button"
            key={p}
            onClick={() => { setAmount(p); setCustom(''); }}
            className={`h-9 rounded-lg border text-sm font-medium transition-colors ${
              !custom && amount === p ? 'border-brand bg-brand-50 text-brand' : 'border-line hover:border-brand'
            }`}
          >
            ₹{p.toLocaleString('en-IN')}
          </button>
        ))}
      </div>
      <label className="block">
        <span className="sr-only">Custom amount in rupees</span>
        <input
          type="number" min="1" step="1" inputMode="numeric" placeholder="Other amount (₹)"
          value={custom} onChange={(e) => setCustom(e.target.value)}
          className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm focus:border-brand focus:outline-none"
        />
      </label>
      <textarea
        rows={2} maxLength={280} placeholder="Message of support (optional)"
        value={message} onChange={(e) => setMessage(e.target.value)}
        className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm focus:border-brand focus:outline-none"
      />
      <label className="flex items-center gap-2 text-sm text-ink-700">
        <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
        Hide my name on the public list
      </label>
      <Button type="submit" className="w-full" disabled={!valid || state.status === 'working'}>
        {state.status === 'working'
          ? <><Loader2 size={16} className="animate-spin" /> Processing…</>
          : <><Heart size={16} /> Donate {valid ? formatINR(value) : ''}</>}
      </Button>
      {state.status === 'error' && <p className="text-sm text-red-700">{state.msg}</p>}
      <p className="text-xs text-muted">
        Sandbox payments via Razorpay test mode — no real money moves. Payment is confirmed server-side.
      </p>
    </form>
  );
}
