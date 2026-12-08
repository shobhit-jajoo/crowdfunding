import { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { ShieldCheck, Menu, X } from 'lucide-react';
import { Button, Container } from '../ui/primitives.jsx';

const nav = [
  { to: '/campaigns', label: 'Campaigns' },
  { to: '/explorer', label: 'Ledger explorer' },
  { to: '/verify', label: 'Verify a document' },
];

export default function Header() {
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-paper/85 backdrop-blur">
      <Container className="flex h-16 items-center justify-between">
        <Link to="/" className="flex items-center gap-2.5">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-ink text-white">
            <ShieldCheck size={20} strokeWidth={2.2} />
          </span>
          <span className="font-display text-lg font-semibold tracking-tight">FundTrace</span>
        </Link>

        <nav className="hidden items-center gap-1 md:flex">
          {nav.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              className={({ isActive }) =>
                `rounded-md px-3 py-2 text-sm transition-colors ${
                  isActive ? 'text-brand' : 'text-ink-700 hover:text-brand'
                }`
              }
            >
              {n.label}
            </NavLink>
          ))}
        </nav>

        <div className="hidden items-center gap-2 md:flex">
          <Button to="/login" variant="ghost" size="sm">Sign in</Button>
          <Button to="/register" size="sm">Start a campaign</Button>
        </div>

        <button
          className="grid h-10 w-10 place-items-center rounded-md md:hidden"
          onClick={() => setOpen((v) => !v)}
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
        >
          {open ? <X size={22} /> : <Menu size={22} />}
        </button>
      </Container>

      {open && (
        <div className="border-t border-line bg-surface md:hidden">
          <Container className="flex flex-col gap-1 py-3">
            {nav.map((n) => (
              <NavLink key={n.to} to={n.to} onClick={() => setOpen(false)} className="rounded-md px-3 py-2.5 text-ink-700 hover:bg-brand-50">
                {n.label}
              </NavLink>
            ))}
            <div className="mt-2 flex gap-2">
              <Button to="/login" variant="outline" size="sm" className="flex-1" onClick={() => setOpen(false)}>Sign in</Button>
              <Button to="/register" size="sm" className="flex-1" onClick={() => setOpen(false)}>Start a campaign</Button>
            </div>
          </Container>
        </div>
      )}
    </header>
  );
}
