import { FileCheck2 } from 'lucide-react';
import { Container } from '../components/ui/primitives.jsx';
import { PageHeader, EmptyState } from './_shared.jsx';

export default function Verify() {
  return (
    <>
      <PageHeader
        title="Verify a document"
        lead="Check whether a document matches the hash recorded on the blockchain — proving it hasn't been altered since it was submitted."
      />
      <Container className="py-12">
        <EmptyState icon={FileCheck2} title="Verification tool coming in Phase 4">
          You'll be able to drop a file here; the browser computes its SHA-256 and we compare it against the
          hash anchored on-chain. Nothing is uploaded — the check happens locally and against the ledger record.
        </EmptyState>
      </Container>
    </>
  );
}
