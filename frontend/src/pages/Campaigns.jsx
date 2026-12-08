import { Megaphone } from 'lucide-react';
import { Container, Button } from '../components/ui/primitives.jsx';
import { PageHeader, EmptyState } from './_shared.jsx';

export default function Campaigns() {
  return (
    <>
      <PageHeader
        title="Campaigns"
        lead="Browse causes raising funds on FundTrace. Search, categories and filters arrive with campaign data."
      />
      <Container className="py-12">
        <EmptyState
          icon={Megaphone}
          title="No campaigns yet"
          action={<Button to="/register">Start the first campaign</Button>}
        >
          Campaign listing connects to the backend in the next phase. Once creators publish and admins
          approve campaigns, they'll appear here with progress and on-chain verification.
        </EmptyState>
      </Container>
    </>
  );
}
