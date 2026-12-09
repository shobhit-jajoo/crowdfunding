import { useState, useEffect, useCallback } from 'react';
import QRCode from 'qrcode';
import { ShieldCheck, ShieldAlert, KeyRound, Copy, Check, Database, Fingerprint, Mail, Trash2 } from 'lucide-react';
import { registerPasskey, passkeysSupported } from '../lib/passkey.js';
import { formatDate as fmtDate } from '../lib/format.js';
import { useNavigate } from 'react-router-dom';
import { authHeader } from '../lib/api.js';
import { api } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Container, Button } from '../components/ui/primitives.jsx';
import { PageHeader } from './_shared.jsx';
import GoogleButton from '../components/GoogleButton.jsx';
import { googleEnabled, getGoogleIdToken } from '../lib/google.js';
import { ReauthDialog } from '../components/StepUp.jsx';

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
      <PageHeader title="Account security" lead="Passkeys, two-step verification, your password, email and your data." />
      <Container className="max-w-3xl space-y-6 py-10">
        {PRIVILEGED.includes(user.role) && !user.mfa_enabled && (
          <div className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
            <ShieldAlert size={18} className="mt-0.5 shrink-0" />
            <p>Two-step verification is <strong>required</strong> for {user.role} accounts. Admin and audit tools stay locked until you turn it on below.</p>
          </div>
        )}
        <EmailCard />
        <PasskeyCard withReauth={withReauth} />
        <MfaCard withReauth={withReauth} />
        <PasswordCard withReauth={withReauth} />
        {googleEnabled && <GoogleCard withReauth={withReauth} />}
        <PrivacyCard withReauth={withReauth} />
      </Container>
      {reauth && (
        <ReauthDialog
          mfa={user.mfa_enabled}
          hasPassword={user.has_password}
          hasPasskey={user.passkey_count > 0}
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

function PrivacyCard({ withReauth }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState('');
  const [state, setState] = useState({ busy: false, error: '' });
  const staff = PRIVILEGED.includes(user.role);

  async function download() {
    setState({ busy: true, error: '' });
    try {
      const res = await fetch('/api/auth/me/export', { headers: authHeader(), credentials: 'include' });
      if (!res.ok) throw new Error('Could not prepare your data, please retry');
      const url = URL.createObjectURL(await res.blob());
      Object.assign(document.createElement('a'), { href: url, download: 'fundtrace-my-data.json' }).click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setState({ busy: false, error: '' });
    } catch (e) { setState({ busy: false, error: e.message }); }
  }

  async function remove() {
    setState({ busy: true, error: '' });
    try {
      await withReauth(() => api.post('/auth/me/delete', { confirm }));
      await logout();
      navigate('/');
    } catch (e) { setState({ busy: false, error: e.message === 'Cancelled' ? '' : e.message }); }
  }

  return (
    <Card icon={Database} title="Your data">
      <p className="mt-2 text-sm text-muted">Download everything FundTrace holds about you (profile, sign-ins, donations, campaigns, activity).
        The blockchain never holds personal data, only hashes.</p>
      <Button size="sm" variant="outline" className="mt-3" onClick={download} disabled={state.busy}>Download my data</Button>
      {!staff && (
        <div className="mt-6 border-t border-line pt-4">
          <p className="text-sm font-medium">Delete my account</p>
          <p className="mt-1 text-sm text-muted">Your name, email, password and sign-in methods are erased and your donations become anonymous.
            Donation amounts and the audit trail are kept, as financial records must be. Creators can delete once every campaign is completed.</p>
          <div className="mt-3 flex gap-2">
            <input className={`${input} max-w-[12rem]`} value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Type DELETE" />
            <Button size="sm" variant="outline" className="border-red-300 text-red-700 hover:border-red-500 hover:text-red-700" onClick={remove} disabled={state.busy || confirm !== 'DELETE'}>Delete account</Button>
          </div>
        </div>
      )}
      {state.error && <p className="mt-3 text-sm text-red-700">{state.error}</p>}
    </Card>
  );
}

function EmailCard() {
  const { user } = useAuth();
  const [state, setState] = useState({ busy: false, msg: '', error: '' });
  async function resend() {
    setState({ busy: true, msg: '', error: '' });
    try {
      await api.post('/auth/email/resend');
      setState({ busy: false, msg: `We sent a new link to ${user.email}. It works once and expires in 24 hours.`, error: '' });
    } catch (e) { setState({ busy: false, msg: '', error: e.message }); }
  }
  return (
    <Card icon={Mail} title="Email address">
      <p className="text-sm text-ink-700">
        {user.email} · {user.email_verified
          ? <span className="font-medium text-verify">confirmed</span>
          : <span className="font-medium text-amber-700">not confirmed yet</span>}
      </p>
      {!user.email_verified && (
        <>
          <p className="mt-2 text-sm text-muted">Confirm your address so we can reach you about your donations and campaigns.
            Campaign creators must confirm it before a campaign can go to review.</p>
          <Button size="sm" variant="outline" className="mt-3" onClick={resend} disabled={state.busy}>Send confirmation link</Button>
        </>
      )}
      {state.msg && <p className="mt-3 text-sm text-verify">{state.msg}</p>}
      {state.error && <p className="mt-3 text-sm text-red-700">{state.error}</p>}
    </Card>
  );
}

function PasskeyCard({ withReauth }) {
  const { reloadUser } = useAuth();
  const [keys, setKeys] = useState(null);
  const [name, setName] = useState('');
  const [state, setState] = useState({ busy: false, error: '' });
  const supported = passkeysSupported();

  const load = useCallback(async () => {
    try { setKeys((await api.get('/auth/passkeys')).passkeys); } catch (e) { setState({ busy: false, error: e.message }); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (fn) => {
    setState({ busy: true, error: '' });
    try { await fn(); await Promise.all([load(), reloadUser()]); setState({ busy: false, error: '' }); }
    catch (e) { setState({ busy: false, error: e.cancelled || e.message === 'Cancelled' ? '' : e.message }); }
  };
  const add = () => run(async () => { await withReauth(() => registerPasskey(name.trim() || 'Passkey')); setName(''); });
  const remove = (id) => run(() => withReauth(() => api.del(`/auth/passkeys/${id}`)));

  return (
    <Card icon={Fingerprint} title="Passkeys">
      <p className="text-sm text-ink-700">Sign in with your fingerprint, face or device PIN instead of a password. A passkey only works on
        this site, so it cannot be phished, and it counts as two-step verification on its own.</p>
      {keys && keys.length > 0 && (
        <ul className="mt-4 divide-y divide-line rounded-lg border border-line">
          {keys.map((k) => (
            <li key={k.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
              <div>
                <p className="font-medium">{k.name}</p>
                <p className="text-xs text-muted">
                  Added {fmtDate(k.created_at)} · {k.last_used_at ? `last used ${fmtDate(k.last_used_at)}` : 'not used yet'}
                  {k.synced ? ' · synced across your devices' : ' · this device only'}
                </p>
              </div>
              <Button size="sm" variant="ghost" onClick={() => remove(k.id)} disabled={state.busy} aria-label={`Remove passkey ${k.name}`}>
                <Trash2 size={15} />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {supported ? (
        <div className="mt-4 flex flex-wrap gap-2">
          <input className={`${input} max-w-[16rem]`} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Name, e.g. My phone" />
          <Button size="sm" onClick={add} disabled={state.busy}>Add a passkey</Button>
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted">This browser does not support passkeys.</p>
      )}
      <p className="mt-3 text-xs text-muted">Passkeys work on https sites and on localhost, not on a bare IP address.</p>
      {state.error && <p className="mt-3 text-sm text-red-700">{state.error}</p>}
    </Card>
  );
}
