import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { Container, Button } from '../components/ui/primitives.jsx';

export default function Auth({ mode = 'login' }) {
  const isLogin = mode === 'login';
  const [notice, setNotice] = useState('');

  function onSubmit(e) {
    e.preventDefault();
    // Auth API is implemented in Phase 2; this form is the UI foundation.
    setNotice('Accounts activate in Phase 2, once the authentication API is in place.');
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
            {isLogin ? 'Sign in to manage campaigns and donations.' : 'Start a campaign or support one — your choice of role comes next.'}
          </p>

          <form className="mt-6 space-y-4" onSubmit={onSubmit}>
            {!isLogin && <Field label="Full name" type="text" name="full_name" placeholder="Asha Verma" />}
            <Field label="Email" type="email" name="email" placeholder="you@example.com" />
            <Field label="Password" type="password" name="password" placeholder="••••••••" />
            <Button type="submit" className="w-full">{isLogin ? 'Sign in' : 'Create account'}</Button>
          </form>

          {notice && (
            <p className="mt-4 rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand">{notice}</p>
          )}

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

function Field({ label, ...props }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-ink-700">{label}</span>
      <input
        {...props}
        className="h-11 w-full rounded-lg border border-line bg-paper px-3.5 text-[0.95rem] outline-none transition-colors focus:border-brand focus:bg-surface"
      />
    </label>
  );
}
