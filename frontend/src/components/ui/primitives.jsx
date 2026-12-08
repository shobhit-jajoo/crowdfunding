import { Link } from 'react-router-dom';

export function Container({ className = '', children }) {
  return <div className={`mx-auto w-full max-w-6xl px-5 sm:px-8 ${className}`}>{children}</div>;
}

const btnBase =
  'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors focus-visible:outline-2 disabled:opacity-50 disabled:pointer-events-none';
const btnSizes = { md: 'h-11 px-5 text-[0.95rem]', sm: 'h-9 px-3.5 text-sm' };
const btnVariants = {
  primary: 'bg-brand text-white hover:bg-brand-600',
  ghost: 'text-ink-700 hover:bg-brand-50',
  outline: 'border border-line bg-surface text-ink hover:border-brand hover:text-brand',
};

export function Button({ as = 'button', to, href, variant = 'primary', size = 'md', className = '', children, ...rest }) {
  const cls = `${btnBase} ${btnSizes[size]} ${btnVariants[variant]} ${className}`;
  if (to) return <Link to={to} className={cls} {...rest}>{children}</Link>;
  if (as === 'a' || href) return <a href={href} className={cls} {...rest}>{children}</a>;
  return <button className={cls} {...rest}>{children}</button>;
}

// Verification badge — green ONLY for a genuine on-chain verified state; amber for pending.
export function VerifyBadge({ state = 'verified', children }) {
  const styles =
    state === 'verified'
      ? 'bg-verify-50 text-verify'
      : state === 'pending'
        ? 'bg-amber-50 text-signal'
        : 'bg-slate-100 text-muted';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${styles}`}>
      {children}
    </span>
  );
}

// Monospace hash/id display — the ONE legitimate place for mono (real ledger data).
export function Hash({ value, chars = 10 }) {
  const short = value.length > chars * 2 ? `${value.slice(0, chars)}…${value.slice(-6)}` : value;
  return (
    <code className="font-mono text-[0.8rem] text-ink-700 break-all" title={value}>
      {short}
    </code>
  );
}
