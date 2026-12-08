import { useAuth } from '../context/AuthContext.jsx';
import { Container, Button } from '../components/ui/primitives.jsx';
import { PageHeader } from './_shared.jsx';

const roleLabel = {
  contributor: 'Contributor',
  campaign_creator: 'Campaign creator',
  administrator: 'Administrator',
  auditor: 'Auditor',
};

export default function Dashboard() {
  const { user } = useAuth();
  return (
    <>
      <PageHeader title={`Hello, ${user.full_name.split(' ')[0]}`} lead={`Signed in as ${roleLabel[user.role]}.`} />
      <Container className="py-12">
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {user.role === 'campaign_creator' && (
            <Card title="Start a campaign" body="Create a fundraiser, break it into milestones, and submit it for approval.">
              <Button to="/campaigns/new" size="sm">New campaign</Button>
            </Card>
          )}
          {user.role === 'administrator' && (
            <Card title="Review queue" body="Approve or reject campaigns submitted for review.">
              <Button to="/admin/campaigns" size="sm">Open review queue</Button>
            </Card>
          )}
          <Card title="Browse campaigns" body="Explore active fundraisers and verify their on-chain records.">
            <Button to="/campaigns" size="sm" variant="outline">View campaigns</Button>
          </Card>
          <Card title="Ledger explorer" body="Inspect the blockchain records behind campaigns and donations.">
            <Button to="/explorer" size="sm" variant="outline">Open explorer</Button>
          </Card>
        </div>
      </Container>
    </>
  );
}

function Card({ title, body, children }) {
  return (
    <div className="flex flex-col rounded-2xl border border-line bg-surface p-6">
      <h3 className="font-display font-semibold">{title}</h3>
      <p className="mt-1.5 flex-1 text-sm text-muted">{body}</p>
      <div className="mt-4">{children}</div>
    </div>
  );
}
