import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../lib/api.js';
import { Container, Button } from '../components/ui/primitives.jsx';
import { PageHeader, EmptyState } from './_shared.jsx';
import CampaignCard from '../components/CampaignCard.jsx';
import { formatINR, formatDate } from '../lib/format.js';
import { Link } from 'react-router-dom';
import { downloadReceipt } from '../lib/receipt.js';

const roleLabel = { contributor: 'Contributor', campaign_creator: 'Campaign creator', administrator: 'Administrator', auditor: 'Auditor' };

export default function Dashboard() {
  const { user } = useAuth();
  return (
    <>
      <PageHeader title={`Hello, ${user.full_name.split(' ')[0]}`} lead={`Signed in as ${roleLabel[user.role]}.`} />
      <Container className="py-10">
        {['administrator', 'auditor'].includes(user.role) && !user.mfa_enabled && (
          <div className="mb-8 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
            Two-step verification is required for your role before admin and audit tools unlock.{' '}
            <Link to="/account/security" className="font-medium underline">Set it up now</Link>.
          </div>
        )}
        {user.role === 'campaign_creator' && <CreatorCampaigns />}
        {user.role === 'administrator' && <AdminSummary />}
        {user.role === 'auditor' && <AuditorSummary />}
        {(user.role === 'contributor' || user.role === 'auditor') && <GenericLinks role={user.role} />}
        <MyDonations />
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

function AuditorSummary() {
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <div className="rounded-2xl border border-line bg-surface p-6">
        <h3 className="font-display font-semibold">Oversight</h3>
        <p className="mt-1.5 text-sm text-muted">Blockchain health, money reconciliation, audit-log anchors and flagged donations.</p>
        <Button to="/admin/oversight" size="sm" className="mt-4">Open oversight</Button>
      </div>
      <div className="rounded-2xl border border-line bg-surface p-6">
        <h3 className="font-display font-semibold">Ledger explorer</h3>
        <p className="mt-1.5 text-sm text-muted">Inspect every block and who signed each record.</p>
        <Button to="/explorer" size="sm" variant="outline" className="mt-4">Open explorer</Button>
      </div>
    </div>
  );
}

function AdminSummary() {
  const [counts, setCounts] = useState(null);
  useEffect(() => {
    Promise.all([
      api.get('/campaigns/pending').then((d) => d.campaigns.length).catch(() => 0),
      api.get('/admin/milestones/queue').then((d) => d.milestones.length).catch(() => 0),
      api.get('/admin/releases/pending').then((d) => d.releases.length).catch(() => 0),
    ]).then(([campaigns, milestones, releases]) => setCounts({ campaigns, milestones, releases }));
  }, []);
  return (
    <div className="grid gap-5 sm:grid-cols-3">
      <div className="rounded-2xl border border-line bg-surface p-6">
        <h3 className="font-display font-semibold">Review queue</h3>
        <p className="mt-1.5 text-sm text-muted">{counts === null ? 'Loading…' : `${counts.campaigns} campaign(s), ${counts.milestones} milestone(s) and ${counts.releases} payout(s) waiting.`}</p>
        <Button to="/admin/campaigns" size="sm" className="mt-4">Open review queue</Button>
      </div>
      <div className="rounded-2xl border border-line bg-surface p-6">
        <h3 className="font-display font-semibold">Oversight</h3>
        <p className="mt-1.5 text-sm text-muted">Blockchain sync, reconciliation and audit anchors.</p>
        <Button to="/admin/oversight" size="sm" variant="outline" className="mt-4">Open oversight</Button>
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

function MyDonations() {
  const [list, setList] = useState(null);
  useEffect(() => { api.get('/donations/mine').then((d) => setList(d.donations)).catch(() => setList([])); }, []);
  if (!list || list.length === 0) return null;
  const total = list.filter((d) => d.status === 'captured').reduce((s, d) => s + d.amount, 0);
  return (
    <section className="mt-12">
      <div className="mb-4 flex items-baseline justify-between">
        <h2 className="font-display text-xl font-semibold">My donations</h2>
        <span className="text-sm text-muted">Total given: <strong className="text-ink">{formatINR(total)}</strong></span>
      </div>
      <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {list.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-4 px-5 py-3 text-sm">
            <div>
              <Link to={`/campaigns/${d.campaign_id}`} className="font-medium hover:text-brand">{d.campaign_title}</Link>
              <p className="text-xs text-muted">{formatDate(d.captured_at)}{d.is_anonymous ? ' · anonymous' : ''}{d.status === 'refunded' ? ' · refunded' : ''}</p>
            </div>
            <span className="flex items-center gap-3">
              {d.status === 'captured' && (
                <button className="text-xs text-brand hover:underline" onClick={async () => downloadReceipt(await api.get(`/donations/${d.id}/receipt`))}>Receipt</button>
              )}
              <span className="font-display font-semibold">{formatINR(d.amount)}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
