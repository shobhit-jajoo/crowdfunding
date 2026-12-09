import { Link } from 'react-router-dom';
import { Container } from '../ui/primitives.jsx';

export default function Footer() {
  return (
    <footer className="mt-24 border-t border-line bg-surface">
      <Container className="flex flex-col gap-6 py-10 sm:flex-row sm:items-center sm:justify-between">
        <div className="max-w-sm">
          <p className="font-display font-semibold">FundTrace</p>
          <p className="mt-1 text-sm text-muted">
            Crowdfunding whose record you don't have to take on trust — every critical event is anchored on a
            permissioned blockchain you can check yourself.
          </p>
        </div>
        <nav className="flex flex-wrap gap-x-8 gap-y-2 text-sm text-ink-700">
          <Link to="/campaigns" className="hover:text-brand">Campaigns</Link>
          <Link to="/explorer" className="hover:text-brand">Ledger explorer</Link>
          <Link to="/verify" className="hover:text-brand">Verify a document</Link>
          <Link to="/privacy" className="hover:text-brand">Privacy & cookies</Link>
          <Link to="/login" className="hover:text-brand">Sign in</Link>
        </nav>
      </Container>
      <div className="border-t border-line">
        <Container className="py-4 text-xs text-muted">
          Academic project. Payments run in a sandbox (no real money). Fund release uses the conventional
          payment workflow; the blockchain records proofs and references, it does not move money.
        </Container>
      </div>
    </footer>
  );
}
