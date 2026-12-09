// Landing page for the emailed confirmation link. The token travels in the URL #fragment, which the
// browser never sends to any server (so it stays out of logs and Referer headers); we post it to the API.
import { useEffect, useRef, useState } from 'react';
import { MailCheck, MailX } from 'lucide-react';
import { Container, Button } from '../components/ui/primitives.jsx';
import { api } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.jsx';

export default function VerifyEmail() {
  const { user, reloadUser } = useAuth();
  const [state, setState] = useState({ status: 'checking', error: '' });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // the token is single-use: never post it twice (React StrictMode)
    started.current = true;
    const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
    window.history.replaceState(null, '', window.location.pathname); // drop the token from the address bar
    if (!token) { setState({ status: 'error', error: 'This link is incomplete. Open the link from the email again.' }); return; }
    api.post('/auth/email/verify', { token })
      .then(() => { setState({ status: 'ok', error: '' }); if (user) reloadUser().catch(() => {}); })
      .catch((e) => setState({ status: 'error', error: e.message }));
  }, [user, reloadUser]);

  const ok = state.status === 'ok';
  const Icon = ok ? MailCheck : MailX;
  return (
    <Container className="flex min-h-[60vh] items-center justify-center py-16">
      <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-7 text-center">
        {state.status === 'checking' ? (
          <p className="text-muted">Confirming your email…</p>
        ) : (
          <>
            <span className={`mx-auto grid h-11 w-11 place-items-center rounded-full ${ok ? 'bg-brand-50 text-verify' : 'bg-red-50 text-red-700'}`}><Icon size={22} /></span>
            <h1 className="mt-4 font-display text-2xl font-semibold tracking-tight">{ok ? 'Email confirmed' : 'Link not valid'}</h1>
            <p className="mt-2 text-sm text-muted">{ok ? 'Thank you. Your email address is now confirmed.' : state.error}</p>
            <Button to={user ? '/account/security' : '/login'} className="mt-6">{user ? 'Account security' : 'Sign in'}</Button>
          </>
        )}
      </div>
    </Container>
  );
}
