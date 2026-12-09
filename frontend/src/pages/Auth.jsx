import { useState, useCallback } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { ShieldCheck, Fingerprint } from 'lucide-react';
import { passkeysSupported } from '../lib/passkey.js';
import { Container, Button } from '../components/ui/primitives.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import Turnstile, { turnstileEnabled } from '../components/Turnstile.jsx';
import GoogleButton from '../components/GoogleButton.jsx';
import { googleEnabled } from '../lib/google.js';

export default function Auth({ mode = 'login' }) {
  const isLogin = mode === 'login';
  const { login, register, verifyMfa, loginWithGoogle, loginWithPasskey } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const dest = location.state?.from?.pathname || '/dashboard';

  const [form, setForm] = useState({ full_name: '', email: '', password: '', role: 'contributor' });
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [captcha, setCaptcha] = useState(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const [mfa, setMfa] = useState(null); // { token } once the password step passed
  const onToken = useCallback((t) => setCaptcha(t), []);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function onSubmit(e) {
    e.preventDefault();
    setError(''); setFieldErrors({}); setBusy(true);
    try {
      if (isLogin) {
        const r = await login(form.email, form.password, captcha || undefined);
        if (r.mfaRequired) { setMfa({ token: r.mfaToken }); return; }
      } else {
        await register({ full_name: form.full_name, email: form.email, password: form.password, role: form.role, captcha_token: captcha || undefined });
      }
      navigate(dest, { replace: true });
    } catch (err) {
      if (err.details && !err.code) setFieldErrors(err.details);
      setError(err.message || 'Something went wrong');
      setCaptcha(null); setCaptchaKey((k) => k + 1); // a token is single-use
    } finally {
      setBusy(false);
    }
  }

  async function onGoogle() {
    setError(''); setFieldErrors({});
    try {
      const r = await loginWithGoogle(isLogin ? undefined : form.role);
      if (r.mfaRequired) { setMfa({ token: r.mfaToken }); return; }
      navigate(dest, { replace: true });
    } catch (err) {
      if (!err.cancelled) setError(err.message || 'Google sign-in failed');
    }
  }

  async function onPasskey() {
    setError(''); setFieldErrors({}); setBusy(true);
    try {
      await loginWithPasskey();
      navigate(dest, { replace: true });
    } catch (err) {
      if (!err.cancelled) setError(err.message || 'Passkey sign-in failed');
    } finally {
      setBusy(false);
    }
  }

  if (mfa) {
    return (
      <MfaStep
        onBack={() => { setMfa(null); setForm((f) => ({ ...f, password: '' })); }}
        onVerify={async (factor) => { await verifyMfa(mfa.token, factor); navigate(dest, { replace: true }); }}
      />
    );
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

          {!isLogin && <div className="mt-6"><RolePicker value={form.role} onChange={(role) => setForm((f) => ({ ...f, role }))} /></div>}
          {isLogin && passkeysSupported() && (
            <Button type="button" variant="outline" className="mt-6 w-full" onClick={onPasskey} disabled={busy}>
              <Fingerprint size={18} /> Sign in with a passkey
            </Button>
          )}
          {googleEnabled && (
            <>
              <div className={isLogin && passkeysSupported() ? 'mt-3' : 'mt-6'}><GoogleButton onClick={onGoogle} label={isLogin ? 'Sign in with Google' : 'Sign up with Google'} /></div>
              <div className="my-5 flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-line" /> or with email <span className="h-px flex-1 bg-line" /></div>
            </>
          )}
          <form className={`${googleEnabled ? '' : 'mt-6 '}space-y-4`} onSubmit={onSubmit} noValidate>
            {!isLogin && (
              <Field label="Full name" type="text" value={form.full_name} onChange={set('full_name')} error={fieldErrors.full_name} placeholder="Asha Verma" />
            )}
            <Field label="Email" type="email" value={form.email} onChange={set('email')} error={fieldErrors.email} placeholder="you@example.com" />
            <Field label="Password" type="password" value={form.password} onChange={set('password')} error={fieldErrors.password} placeholder="••••••••" />
            {!isLogin && <p className="-mt-2 text-xs text-muted">At least 10 characters, with a letter and a number.</p>}
            <Turnstile onToken={onToken} resetKey={captchaKey} />
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy || (turnstileEnabled && !captcha)}>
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

function MfaStep({ onVerify, onBack }) {
  const [useRecovery, setUseRecovery] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError(''); setBusy(true);
    try {
      await onVerify(useRecovery ? { recoveryCode: value.trim() } : { code: value.trim() });
    } catch (err) {
      setError(err.message);
      if (err.status === 401 && /expired/i.test(err.message)) onBack();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Container className="flex min-h-[70vh] items-center justify-center py-14">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-7">
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-brand-50 text-brand"><ShieldCheck size={20} /></span>
        <h1 className="mt-4 font-display text-2xl font-semibold tracking-tight">Two-step verification</h1>
        <p className="mt-1.5 text-sm text-muted">
          {useRecovery ? 'Enter one of your saved recovery codes. Each code works once.' : 'Enter the 6-digit code from your authenticator app.'}
        </p>
        <form className="mt-6 space-y-4" onSubmit={submit}>
          <Field
            label={useRecovery ? 'Recovery code' : 'Verification code'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            inputMode={useRecovery ? 'text' : 'numeric'}
            autoComplete="one-time-code"
            autoFocus
            placeholder={useRecovery ? 'abcde-12345' : '123456'}
            maxLength={useRecovery ? 11 : 6}
          />
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <Button type="submit" className="w-full" disabled={busy || !value}>{busy ? 'Verifying…' : 'Verify and sign in'}</Button>
        </form>
        <div className="mt-5 flex justify-between text-sm">
          <button className="text-muted hover:text-ink" onClick={onBack}>← Back</button>
          <button className="font-medium text-brand hover:underline" onClick={() => { setUseRecovery((v) => !v); setValue(''); setError(''); }}>
            {useRecovery ? 'Use authenticator code' : 'Use a recovery code'}
          </button>
        </div>
      </div>
    </Container>
  );
}
