import { useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { Container, Button } from '../components/ui/primitives.jsx';
import { useAuth } from '../context/AuthContext.jsx';

export default function Auth({ mode = 'login' }) {
  const isLogin = mode === 'login';
  const { login, register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const dest = location.state?.from?.pathname || '/dashboard';

  const [form, setForm] = useState({ full_name: '', email: '', password: '', role: 'contributor' });
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function onSubmit(e) {
    e.preventDefault();
    setError(''); setFieldErrors({}); setBusy(true);
    try {
      if (isLogin) await login(form.email, form.password);
      else await register({ full_name: form.full_name, email: form.email, password: form.password, role: form.role });
      navigate(dest, { replace: true });
    } catch (err) {
      if (err.details) setFieldErrors(err.details);
      setError(err.message || 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Container className="flex min-h-[70vh] items-center justify-center py-14">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-ink text-white"><ShieldCheck size={20} /></span>
          <span className="font-display text-lg font-semibold">FundTrace</span>
        </div>

        <div className="rounded-2xl border border-line bg-surface p-7">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {isLogin ? 'Welcome back' : 'Create your account'}
          </h1>
          <p className="mt-1.5 text-sm text-muted">
            {isLogin ? 'Sign in to manage campaigns and donations.' : 'Choose how you’ll use FundTrace — you can donate either way.'}
          </p>

          <form className="mt-6 space-y-4" onSubmit={onSubmit} noValidate>
            {!isLogin && (
              <>
                <Field label="Full name" type="text" value={form.full_name} onChange={set('full_name')} error={fieldErrors.full_name} placeholder="Asha Verma" />
                <RolePicker value={form.role} onChange={(role) => setForm((f) => ({ ...f, role }))} />
              </>
            )}
            <Field label="Email" type="email" value={form.email} onChange={set('email')} error={fieldErrors.email} placeholder="you@example.com" />
            <Field label="Password" type="password" value={form.password} onChange={set('password')} error={fieldErrors.password} placeholder="••••••••" />
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? 'Please wait…' : isLogin ? 'Sign in' : 'Create account'}
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-muted">
            {isLogin ? (
              <>New to FundTrace? <Link to="/register" className="font-medium text-brand hover:underline">Create an account</Link></>
            ) : (
              <>Already have an account? <Link to="/login" className="font-medium text-brand hover:underline">Sign in</Link></>
            )}
          </p>
        </div>
      </div>
    </Container>
  );
}

function Field({ label, error, ...props }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-ink-700">{label}</span>
      <input
        {...props}
        className={`h-11 w-full rounded-lg border bg-paper px-3.5 text-[0.95rem] outline-none transition-colors focus:bg-surface ${
          error ? 'border-red-400 focus:border-red-500' : 'border-line focus:border-brand'
        }`}
      />
      {error && <span className="mt-1 block text-xs text-red-600">{Array.isArray(error) ? error[0] : error}</span>}
    </label>
  );
}

function RolePicker({ value, onChange }) {
  const opts = [
    { v: 'contributor', t: 'Support causes', d: 'Donate and track campaigns' },
    { v: 'campaign_creator', t: 'Raise funds', d: 'Create and run campaigns' },
  ];
  return (
    <div className="grid grid-cols-2 gap-3">
      {opts.map((o) => (
        <button
          type="button"
          key={o.v}
          onClick={() => onChange(o.v)}
          className={`rounded-lg border p-3 text-left transition-colors ${
            value === o.v ? 'border-brand bg-brand-50' : 'border-line hover:border-brand/50'
          }`}
        >
          <span className="block text-sm font-medium text-ink">{o.t}</span>
          <span className="mt-0.5 block text-xs text-muted">{o.d}</span>
        </button>
      ))}
    </div>
  );
}
