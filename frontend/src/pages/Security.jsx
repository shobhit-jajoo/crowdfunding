import { useState } from 'react';
import QRCode from 'qrcode';
import { ShieldCheck, ShieldAlert, KeyRound, Copy, Check } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Container, Button } from '../components/ui/primitives.jsx';
import { PageHeader } from './_shared.jsx';
import GoogleButton from '../components/GoogleButton.jsx';
import { googleEnabled, getGoogleIdToken } from '../lib/google.js';

const PRIVILEGED = ['administrator', 'auditor'];
const input = 'h-11 w-full rounded-lg border border-line bg-paper px-3.5 text-[0.95rem] outline-none focus:border-brand focus:bg-surface';

export default function Security() {
  const { user } = useAuth();
  const [reauth, setReauth] = useState(null); // pending action awaiting re-authentication

  // Run a high-risk action; if the server asks for step-up, prompt and retry once.
  async function withReauth(action) {
    try {
      return await action();
    } catch (err) {
      if (err.code !== 'REAUTH_REQUIRED') throw err;
      return new Promise((resolve, reject) => setReauth({ retry: action, resolve, reject }));
    }
  }

  return (
    <>
      <PageHeader title="Account security" lead="Two-step verification, recovery codes and your password." />
      <Container className="max-w-3xl space-y-6 py-10">
        {PRIVILEGED.includes(user.role) && !user.mfa_enabled && (
          <div className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
            <ShieldAlert size={18} className="mt-0.5 shrink-0" />
            <p>Two-step verification is <strong>required</strong> for {user.role} accounts. Admin and audit tools stay locked until you turn it on below.</p>
          </div>
        )}
        <MfaCard withReauth={withReauth} />
        <PasswordCard withReauth={withReauth} />
        {googleEnabled && <GoogleCard withReauth={withReauth} />}
      </Container>
      {reauth && (
        <ReauthDialog
          mfa={user.mfa_enabled}
          hasPassword={user.has_password}
          onCancel={() => { reauth.reject(new Error('Cancelled')); setReauth(null); }}
          onDone={async () => {
            const r = reauth; setReauth(null);
            try { r.resolve(await r.retry()); } catch (e) { r.reject(e); }
          }}
        />
      )}
    </>
  );
}

function Card({ icon: Icon, title, children }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-6">
      <h2 className="inline-flex items-center gap-2 font-display text-lg font-semibold"><Icon size={18} className="text-brand" /> {title}</h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function MfaCard({ withReauth }) {
  const { user, reloadUser } = useAuth();
  const [setup, setSetup] = useState(null); // { secret, qr }
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState(null);
  const [msg, setMsg] = useState({ error: '', busy: false });

  const run = async (fn) => {
    setMsg({ error: '', busy: true });
    try { await fn(); setMsg({ error: '', busy: false }); }
    catch (e) { setMsg({ error: e.message === 'Cancelled' ? '' : e.message, busy: false }); }
  };

  const start = () => run(async () => {
    const d = await api.post('/auth/mfa/setup');
    // QR is rendered locally — the secret never goes to a third-party QR service.
    setSetup({ secret: d.secret, qr: await QRCode.toDataURL(d.otpauth_uri, { margin: 1, width: 192 }) });
  });
  const enable = (e) => { e.preventDefault(); run(async () => {
    const d = await api.post('/auth/mfa/enable', { code });
    setCodes(d.recovery_codes); setSetup(null); setCode('');
    await reloadUser();
  }); };
  const regenerate = () => run(async () => setCodes((await withReauth(() => api.post('/auth/mfa/recovery-codes'))).recovery_codes));
  const disable = () => run(async () => { await withReauth(() => api.post('/auth/mfa/disable')); await reloadUser(); });

  return (
    <Card icon={ShieldCheck} title="Two-step verification">
      {codes && <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />}

      {!codes && user.mfa_enabled && (
        <>
          <p className="text-sm text-ink-700"><span className="font-medium text-verify">On.</span> Sign-ins need a code from your authenticator app.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={regenerate} disabled={msg.busy}>New recovery codes</Button>
            {!PRIVILEGED.includes(user.role) && <Button size="sm" variant="outline" onClick={disable} disabled={msg.busy}>Turn off</Button>}
          </div>
        </>
      )}

      {!codes && !user.mfa_enabled && !setup && (
        <>
          <p className="text-sm text-ink-700">Protect your account with an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, …).</p>
          <Button size="sm" className="mt-4" onClick={start} disabled={msg.busy}>Set up two-step verification</Button>
        </>
      )}

      {setup && (
        <form onSubmit={enable} className="grid gap-5 sm:grid-cols-[auto_1fr]">
          <img src={setup.qr} alt="QR code for your authenticator app" className="h-48 w-48 rounded-lg border border-line" />
          <div className="space-y-3 text-sm">
            <p>1. Scan the QR code with your authenticator app.</p>
            <p className="text-muted">Can't scan? Enter this key manually:</p>
            <code className="block break-all rounded-md bg-paper px-3 py-2 font-mono text-xs">{setup.secret}</code>
            <p>2. Enter the 6-digit code it shows.</p>
            <input className={input} value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" maxLength={6} autoComplete="one-time-code" placeholder="123456" />
            <Button type="submit" size="sm" disabled={msg.busy || code.length !== 6}>Verify and turn on</Button>
          </div>
        </form>
      )}
      {msg.error && <p className="mt-3 text-sm text-red-700">{msg.error}</p>}
    </Card>
  );
}

function RecoveryCodes({ codes, onDone }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
      <p className="text-sm font-medium text-amber-900">Save these recovery codes now — they are shown only once.</p>
      <p className="mt-1 text-xs text-amber-900">Each code signs you in once if you lose your phone. Store them somewhere safe (a password manager).</p>
      <ul className="mt-3 grid grid-cols-2 gap-1.5 font-mono text-sm">
        {codes.map((c) => <li key={c} className="rounded bg-white px-2 py-1">{c}</li>)}
      </ul>
      <div className="mt-3 flex gap-2">
        <Button size="sm" variant="outline" onClick={() => { navigator.clipboard?.writeText(codes.join('\n')); setCopied(true); }}>
          {copied ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy</>}
        </Button>
        <Button size="sm" onClick={onDone}>I've saved them</Button>
      </div>
    </div>
  );
}

function GoogleCard({ withReauth }) {
  const { user, reloadUser } = useAuth();
  const [state, setState] = useState({ error: '', busy: false });
  const run = async (fn) => {
    setState({ error: '', busy: true });
    try { await fn(); await reloadUser(); setState({ error: '', busy: false }); }
    catch (e) { setState({ error: e.cancelled || e.message === 'Cancelled' ? '' : e.message, busy: false }); }
  };
  const link = () => run(async () => {
    const idToken = await getGoogleIdToken();
    await withReauth(() => api.post('/auth/google/link', { id_token: idToken }));
  });
  const unlink = () => run(() => withReauth(() => api.post('/auth/google/unlink')));

  return (
    <Card icon={ShieldCheck} title="Google sign-in">
      {user.google_linked ? (
        <>
          <p className="text-sm text-ink-700"><span className="font-medium text-verify">Linked.</span> You can sign in with your Google account.</p>
          {user.has_password
            ? <Button size="sm" variant="outline" className="mt-4" onClick={unlink} disabled={state.busy}>Unlink Google</Button>
            : <p className="mt-2 text-xs text-muted">Set a password above before unlinking Google, so you can still sign in.</p>}
        </>
      ) : (
        <>
          <p className="text-sm text-ink-700">Link your Google account to sign in with one click. Two-step verification still applies.</p>
          <div className="mt-4 max-w-xs"><GoogleButton onClick={link} label="Link Google account" disabled={state.busy} /></div>
        </>
      )}
      {state.error && <p className="mt-3 text-sm text-red-700">{state.error}</p>}
    </Card>
  );
}

function PasswordCard({ withReauth }) {
  const { startSession, user } = useAuth();
  const [pw, setPw] = useState('');
  const [state, setState] = useState({ error: '', ok: false, busy: false });

  async function submit(e) {
    e.preventDefault();
    setState({ error: '', ok: false, busy: true });
    try {
      const data = await withReauth(() => api.post('/auth/password', { new_password: pw }));
      startSession(data); // the server revoked every session and issued a fresh one for this device
      setPw('');
      setState({ error: '', ok: true, busy: false });
    } catch (err) {
      setState({ error: err.message === 'Cancelled' ? '' : (err.details?.new_password?.[0] || err.message), ok: false, busy: false });
    }
  }

  return (
    <Card icon={KeyRound} title={user.has_password ? 'Password' : 'Set a password'}>
      {!user.has_password && <p className="mb-3 text-sm text-muted">You sign in with Google. Adding a password gives you a second way in.</p>}
      <form onSubmit={submit} className="space-y-3">
        <input className={input} type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" placeholder="New password (10+ characters, letter + number)" />
        <Button type="submit" size="sm" disabled={state.busy || pw.length < 10}>{user.has_password ? 'Change password' : 'Set password'}</Button>
        <p className="text-xs text-muted">Changing your password signs you out on every other device.</p>
        {state.error && <p className="text-sm text-red-700">{state.error}</p>}
        {state.ok && <p className="text-sm text-verify">Password changed. Other devices have been signed out.</p>}
      </form>
    </Card>
  );
}

function ReauthDialog({ mfa, hasPassword, onDone, onCancel }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await api.post('/auth/reauth', { password, code: mfa ? code : undefined });
      await onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  // Accounts without a password confirm identity with a fresh Google sign-in instead.
  async function confirmWithGoogle() {
    setBusy(true); setError('');
    try {
      const idToken = await getGoogleIdToken();
      await api.post('/auth/reauth', { google_id_token: idToken, code: mfa ? code : undefined });
      await onDone();
    } catch (err) {
      if (!err.cancelled) setError(err.message);
      setBusy(false);
    }
  }

  if (!hasPassword) {
    return (
      <div className="fixed inset-0 z-50 grid place-items-center bg-ink/40 px-4" role="dialog" aria-modal="true" aria-labelledby="reauth-title">
        <div className="w-full max-w-sm space-y-3 rounded-2xl bg-surface p-6 shadow-xl">
          <h2 id="reauth-title" className="font-display text-lg font-semibold">Confirm it's you</h2>
          <p className="text-sm text-muted">Sign in with Google again{mfa ? ' and enter an authenticator code' : ''} to continue.</p>
          {mfa && <input className={input} value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" maxLength={6} autoComplete="one-time-code" placeholder="6-digit code" />}
          <GoogleButton onClick={confirmWithGoogle} label="Confirm with Google" disabled={busy || (mfa && code.length !== 6)} />
          {error && <p className="text-sm text-red-700">{error}</p>}
          <div className="flex justify-end"><Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button></div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/40 px-4" role="dialog" aria-modal="true" aria-labelledby="reauth-title">
      <form onSubmit={submit} className="w-full max-w-sm space-y-3 rounded-2xl bg-surface p-6 shadow-xl">
        <h2 id="reauth-title" className="font-display text-lg font-semibold">Confirm it's you</h2>
        <p className="text-sm text-muted">For your security, re-enter your password{mfa ? ' and an authenticator code' : ''} to continue.</p>
        <input className={input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" placeholder="Current password" autoFocus />
        {mfa && <input className={input} value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" maxLength={6} autoComplete="one-time-code" placeholder="6-digit code" />}
        {error && <p className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
          <Button type="submit" size="sm" disabled={busy || !password || (mfa && code.length !== 6)}>{busy ? 'Checking…' : 'Confirm'}</Button>
        </div>
      </form>
    </div>
  );
}
