import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';
import { Container, Button } from '../components/ui/primitives.jsx';
import { PageHeader, EmptyState } from './_shared.jsx';
import CampaignCard from '../components/CampaignCard.jsx';

const roleLabel = { contributor: 'Contributor', campaign_creator: 'Campaign creator', administrator: 'Administrator', auditor: 'Auditor' };

export default function Dashboard() {
  const { user } = useAuth();
  return (
    <>
      <PageHeader title={`Hello, ${user.full_name.split(' ')[0]}`} lead={`Signed in as ${roleLabel[user.role]}.`} />
      <Container className="py-10">
        {user.role === 'campaign_creator' && <CreatorCampaigns />}
        {user.role === 'administrator' && <AdminSummary />}
        {(user.role === 'contributor' || user.role === 'auditor') && <GenericLinks role={user.role} />}
      </Container>
    </>
  );
}

function CreatorCampaigns() {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/campaigns/mine').then((d) => setList(d.campaigns)).catch((e) => setError(e.message)); }, []);
  return (
    <section>
      <div className="mb-6 flex items-center justify-between">
        <h2 className="font-display text-xl font-semibold">My campaigns</h2>
        <Button to="/campaigns/new" size="sm"><Plus size={16} /> New campaign</Button>
      </div>
      {error && <p className="text-red-700">{error}</p>}
      {list === null && !error && <p className="py-10 text-muted">Loading…</p>}
      {list && list.length === 0 && (
        <EmptyState title="No campaigns yet" action={<Button to="/campaigns/new">Create your first campaign</Button>}>
          Create a campaign, add the details, then submit it for review.
        </EmptyState>
      )}
      {list && list.length > 0 && (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((c) => <CampaignCard key={c.id} campaign={c} showStatus />)}
        </div>
      )}
    </section>
  );
}

function AdminSummary() {
  const [count, setCount] = useState(null);
  useEffect(() => { api.get('/campaigns/pending').then((d) => setCount(d.campaigns.length)).catch(() => setCount(0)); }, []);
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <div className="rounded-2xl border border-line bg-surface p-6">
        <h3 className="font-display font-semibold">Review queue</h3>
        <p className="mt-1.5 text-sm text-muted">{count === null ? 'Loading…' : `${count} campaign(s) awaiting review.`}</p>
        <Button to="/admin/campaigns" size="sm" className="mt-4">Open review queue</Button>
      </div>
      <div className="rounded-2xl border border-line bg-surface p-6">
        <h3 className="font-display font-semibold">Ledger explorer</h3>
        <p className="mt-1.5 text-sm text-muted">Inspect on-chain records across the platform.</p>
        <Button to="/explorer" size="sm" variant="outline" className="mt-4">Open explorer</Button>
      </div>
    </div>
  );
}

function GenericLinks() {
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <div className="rounded-2xl border border-line bg-surface p-6">
        <h3 className="font-display font-semibold">Browse campaigns</h3>
        <p className="mt-1.5 text-sm text-muted">Explore active fundraisers and verify their on-chain records.</p>
        <Button to="/campaigns" size="sm" className="mt-4">View campaigns</Button>
      </div>
      <div className="rounded-2xl border border-line bg-surface p-6">
        <h3 className="font-display font-semibold">Ledger explorer</h3>
        <p className="mt-1.5 text-sm text-muted">Independently inspect the blockchain records.</p>
        <Button to="/explorer" size="sm" variant="outline" className="mt-4">Open explorer</Button>
      </div>
    </div>
  );
}
