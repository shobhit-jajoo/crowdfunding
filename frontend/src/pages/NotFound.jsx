import { Container, Button } from '../components/ui/primitives.jsx';

export default function NotFound() {
  return (
    <Container className="flex min-h-[60vh] flex-col items-center justify-center py-20 text-center">
      <p className="font-mono text-sm text-muted">404</p>
      <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight">This page isn't on the ledger</h1>
      <p className="mt-2 max-w-sm text-muted">The page you're looking for doesn't exist or has moved.</p>
      <Button to="/" className="mt-6">Back to home</Button>
    </Container>
  );
}
