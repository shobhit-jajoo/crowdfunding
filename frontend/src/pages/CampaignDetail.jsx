import { useEffect, useState, useCallback, lazy, Suspense } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { Calendar, User, Pencil, Send } from 'lucide-react';
import { api } from '../lib/api.js';
import { Container, Button } from '../components/ui/primitives.jsx';
import { StatusBadge } from '../components/CampaignCard.jsx';
import { formatINR, formatDate, progressPct, CATEGORY_LABELS } from '../lib/format.js';
import { useAuth } from '../context/AuthContext.jsx';
import ChainPanel from '../components/ChainPanel.jsx';
import DonatePanel from '../components/DonatePanel.jsx';
import DonationList from '../components/DonationList.jsx';
import Gallery from '../components/Gallery.jsx';
import CampaignDocuments from '../components/CampaignDocuments.jsx';
import Milestones from '../components/Milestones.jsx';
const FundingChart = lazy(() => import('../components/charts/FundingChart.jsx')); // recharts loads only when needed

export default function CampaignDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [c, setC] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [donationsKey, setDonationsKey] = useState(0);

  const load = useCallback(() => {
    setError('');
    api.get(`/campaigns/${id}`).then((d) => setC(d.campaign)).catch((e) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);

  async function submitForApproval() {
    setBusy(true);
    try { await api.post(`/campaigns/${id}/submit`); load(); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  if (error) return <Container className="py-20 text-center text-red-700">{error}</Container>;
  if (!c) return <Container className="py-20 text-center text-muted">Loading…</Container>;

  const pct = progressPct(c.raised_amount, c.goal_amount);
  const isOwner = user && user.id === c.creator.id;
  const canEdit = isOwner && ['draft', 'rejected'].includes(c.status);

  return (
    <Container className="py-10">
      <div className="grid gap-10 lg:grid-cols-[1.6fr_1fr]">
        <div>
          <Gallery campaignId={c.id} />
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium text-brand">{CATEGORY_LABELS[c.category]}</span>
            <StatusBadge status={c.status} />
          </div>
          <h1 className="mt-3 font-display text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">{c.title}</h1>
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted">
            <span className="inline-flex items-center gap-1.5"><User size={15} /> {c.creator.name}</span>
            <span className="inline-flex items-center gap-1.5"><Calendar size={15} /> Ends {formatDate(c.deadline)}</span>
          </div>

          {c.status === 'rejected' && c.rejection_reason && (
            <p className="mt-5 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
              <strong>Rejected:</strong> {c.rejection_reason}
            </p>
          )}

          <p className="mt-6 text-lg text-ink-700">{c.summary}</p>
          <div className="mt-6 whitespace-pre-line leading-relaxed text-ink-700">{c.description}</div>
          {['active', 'approved', 'completed'].includes(c.status) && <Suspense fallback={null}><FundingChart campaignId={c.id} refreshKey={donationsKey} /></Suspense>}
          <Milestones campaign={c} user={user} onCampaignChange={load} />
          <CampaignDocuments campaignId={c.id} />
        </div>

        <aside className="space-y-5">
          <div className="rounded-2xl border border-line bg-surface p-6">
            <div className="h-2 w-full overflow-hidden rounded-full bg-line">
              <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <span className="font-display text-2xl font-semibold">{formatINR(c.raised_amount)}</span>
              <span className="text-sm text-muted">of {formatINR(c.goal_amount)}</span>
            </div>
            <p className="mt-1 text-sm text-muted">{pct}% funded</p>

            {(c.status === 'active' || c.status === 'approved') && !isOwner && (
              <DonatePanel campaign={c} user={user} onDonated={() => { load(); setDonationsKey((k) => k + 1); }} />
            )}
            {canEdit && (
              <div className="mt-5 flex gap-2">
                <Button to={`/campaigns/${c.id}/edit`} variant="outline" size="sm" className="flex-1"><Pencil size={15} /> Edit</Button>
                <Button onClick={submitForApproval} size="sm" className="flex-1" disabled={busy}>
                  <Send size={15} /> {busy ? 'Submitting…' : 'Submit for review'}
                </Button>
              </div>
            )}
          </div>

          {/* Real on-chain verification (Milestone 2.3). Renders only when a committed record exists. */}
          <ChainPanel campaignId={c.id} />
          {['active', 'approved', 'completed'].includes(c.status) && (
            <DonationList campaignId={c.id} refreshKey={donationsKey} />
          )}
        </aside>
      </div>
    </Container>
  );
}
