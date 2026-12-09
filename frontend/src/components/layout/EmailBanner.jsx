import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail } from 'lucide-react';
import { Container } from '../ui/primitives.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { api } from '../../lib/api.js';

/** Shown to signed-in users whose email address is not confirmed yet. */
export default function EmailBanner() {
  const { user } = useAuth();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  if (!user || user.email_verified) return null;
  async function resend() {
    setBusy(true);
    try { await api.post('/auth/email/resend'); setNote('Link sent. Check your inbox.'); }
    catch (e) { setNote(e.message); }
    finally { setBusy(false); }
  }
  return (
    <div className="border-b border-amber-200 bg-amber-50 text-amber-900">
      <Container className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
        <Mail size={16} className="shrink-0" />
        <span>Please confirm your email address ({user.email}).</span>
        {note
          ? <span className="font-medium">{note}</span>
          : <button className="font-medium underline underline-offset-2 disabled:opacity-60" onClick={resend} disabled={busy}>Resend link</button>}
        <Link to="/account/security" className="ml-auto hidden text-amber-800 hover:underline sm:inline">Account security</Link>
      </Container>
    </div>
  );
}
