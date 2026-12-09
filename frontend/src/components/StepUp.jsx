// Step-up re-authentication: high-risk actions (fund releases, MFA/password changes) need a fresh
// password (+ authenticator code) check. useStepUp() runs an action and, if the server answers
// REAUTH_REQUIRED, asks the user to confirm it's them and retries once.
import { useCallback, useState } from 'react';
import { api } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Button } from './ui/primitives.jsx';
import GoogleButton from './GoogleButton.jsx';
import { getGoogleIdToken } from '../lib/google.js';
import { reauthWithPasskey, passkeysSupported } from '../lib/passkey.js';
import { Fingerprint } from 'lucide-react';

const input = 'h-11 w-full rounded-lg border border-line bg-paper px-3.5 text-[0.95rem] outline-none focus:border-brand focus:bg-surface';

export function useStepUp() {
  const { user } = useAuth();
  const [pending, setPending] = useState(null);
  const withReauth = useCallback(async (action) => {
    try {
      return await action();
    } catch (err) {
      if (err.code !== 'REAUTH_REQUIRED') throw err;
      return new Promise((resolve, reject) => setPending({ retry: action, resolve, reject }));
    }
  }, []);
  const dialog = pending && user ? (
    <ReauthDialog
      mfa={user.mfa_enabled}
      hasPassword={user.has_password}
      hasPasskey={user.passkey_count > 0}
      onCancel={() => { pending.reject(new Error('Cancelled')); setPending(null); }}
      onDone={async () => {
        const r = pending; setPending(null);
        try { r.resolve(await r.retry()); } catch (e) { r.reject(e); }
      }}
    />
  ) : null;
  return { withReauth, dialog };
}

export function ReauthDialog({ mfa, hasPassword, hasPasskey = false, onDone, onCancel }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // A passkey alone is enough: it proves the device AND a fingerprint/face/PIN check.
  async function confirmWithPasskey() {
    setBusy(true); setError('');
    try {
      await reauthWithPasskey();
      await onDone();
    } catch (err) {
      if (!err.cancelled) setError(err.message);
      setBusy(false);
    }
  }
  const passkeyOption = hasPasskey && passkeysSupported() ? (
    <>
      <Button type="button" variant="outline" className="w-full" onClick={confirmWithPasskey} disabled={busy}>
        <Fingerprint size={16} /> Use a passkey
      </Button>
      <div className="flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" /></div>
    </>
  ) : null;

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
          {passkeyOption}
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
        {passkeyOption}
        <input className={input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" placeholder="Current password" autoFocus={!hasPasskey} />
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
