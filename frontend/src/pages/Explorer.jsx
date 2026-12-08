import { Boxes } from 'lucide-react';
import { Container } from '../components/ui/primitives.jsx';
import { PageHeader, EmptyState } from './_shared.jsx';

export default function Explorer() {
  return (
    <>
      <PageHeader
        title="Ledger explorer"
        lead="Inspect the blockchain records behind FundTrace: blocks, transaction IDs, timestamps, hashes and the campaign or donation each one proves."
      />
      <Container className="py-12">
        <EmptyState icon={Boxes} title="Not connected yet">
          The explorer reads from the Hyperledger Fabric network, which is wired to the backend in Phase 6.
          The network itself is already running and verified — this view will surface its real transactions.
        </EmptyState>
      </Container>
    </>
  );
}
