import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, X, Flag, Banknote } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Container, Button } from '../components/ui/primitives.jsx';
import { useStepUp } from '../components/StepUp.jsx';
import { PageHeader, EmptyState } from './_shared.jsx';
import { formatINR, formatDate, CATEGORY_LABELS } from '../lib/format.js';

export default function AdminQueue() {
  const { user } = useAuth();
  const [list, setList] = useState(null);
  const [milestones, setMilestones] = useState(null);
  const [releases, setReleases] = useState(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const { withReauth, dialog } = useStepUp();

  const load = () => {
    setError('');
    api.get('/campaigns/pending').then((d) => setList(d.campaigns)).catch((e) => setError(e.message));
    api.get('/admin/milestones/queue').then((d) => setMilestones(d.milestones)).catch((e) => setError(e.message));
    api.get('/admin/releases/pending').then((d) => setReleases(d.releases)).catch((e) => setError(e.message));
  };
  useEffect(load, []);

  async function act(id, fn) {
    setBusyId(id); setError('');
    try { await fn(); load(); }
    catch (e) { if (e.message !== 'Cancelled') setError(e.message); }
    finally { setBusyId(null); }
  }
  const approve = (id) => act(id, () => api.post(`/campaigns/${id}/approve`));
  function reject(id) {
    const reason = window.prompt('Reason for rejection (shown to the creator):');
    if (reason) act(id, () => api.post(`/campaigns/${id}/reject`, { reason }));
  }
  const confirmRelease = (id) => act(id, () => withReauth(() => api.post(`/admin/releases/${id}/confirm`)));
  const cancelRelease = (id) => { if (window.confirm('Cancel this payout record? It can be recorded again.')) act(id, () => withReauth(() => api.post(`/admin/releases/${id}/cancel`))); };

  return (
    <>
      <PageHeader title="Review queue" lead="Campaigns awaiting approval, milestone evidence awaiting review, and payouts awaiting a second administrator." />
      <Container className="space-y-12 py-10">
        {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-red-700">{error}</p>}

        <section>
          <h2 className="mb-4 font-display text-xl font-semibold">Campaigns</h2>
          {list === null && !error && <p className="py-6 text-muted">Loading…</p>}
          {list && list.length === 0 && <EmptyState title="Queue is empty">No campaigns are waiting for review right now.</EmptyState>}
          {list && list.length > 0 && (
            <ul className="space-y-4">
              {list.map((c) => (
                <li key={c.id} className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm text-brand">{CATEGORY_LABELS[c.category]}</div>
                    <Link to={`/campaigns/${c.id}`} className="font-display font-semibold hover:text-brand">{c.title}</Link>
                    <p className="mt-0.5 text-sm text-muted">{c.creator.name} · goal {formatINR(c.goal_amount)} · ends {formatDate(c.deadline)}</p>
                  </div>
                  <div className="flex gap-2">
                    <Button onClick={() => approve(c.id)} size="sm" disabled={busyId === c.id}><Check size={15} /> Approve</Button>
                    <Button onClick={() => reject(c.id)} size="sm" variant="outline" disabled={busyId === c.id}><X size={15} /> Reject</Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h2 className="mb-1 inline-flex items-center gap-2 font-display text-xl font-semibold"><Flag size={18} className="text-brand" /> Milestone evidence</h2>
          <p className="mb-4 text-sm text-muted">Open the campaign to read the creator's report, download the evidence and approve or request changes.</p>
          {milestones && milestones.length === 0 && <p className="text-sm text-muted">No milestones are waiting for review.</p>}
          {milestones && milestones.length > 0 && (
            <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
              {milestones.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-sm">
                  <div className="min-w-0">
                    <Link to={`/campaigns/${m.campaign_id}`} className="font-medium hover:text-brand">{m.campaign_title}</Link>
                    <p className="text-muted">Milestone {m.seq}: {m.title} · {formatINR(m.target_amount)} · submitted {formatDate(m.submitted_at)}{m.submission_count > 1 ? ` (attempt ${m.submission_count})` : ''}</p>
                  </div>
                  <Button to={`/campaigns/${m.campaign_id}`} size="sm" variant="outline">Review</Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h2 className="mb-1 inline-flex items-center gap-2 font-display text-xl font-semibold"><Banknote size={18} className="text-brand" /> Payouts awaiting confirmation</h2>
          <p className="mb-4 text-sm text-muted">
            Two-person rule: check the reference against the bank statement, then confirm. You cannot confirm a payout you recorded
            yourself, and both steps ask you to re-enter your password and code.
          </p>
          {releases && releases.length === 0 && <p className="text-sm text-muted">No payouts are waiting.</p>}
          {releases && releases.length > 0 && (
            <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
              {releases.map((r) => {
                const mine = r.requested_by === user.id;
                return (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-sm">
                    <div className="min-w-0">
                      <Link to={`/campaigns/${r.campaign_id}`} className="font-medium hover:text-brand">{r.campaign_title}</Link>
                      <p className="text-muted">
                        Milestone {r.seq}: {r.milestone_title} · <strong className="text-ink">{formatINR(r.amount)}</strong> via {r.method.replace('_', ' ')} · ref <code className="font-mono">{r.reference}</code> · recorded {formatDate(r.requested_at)}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => confirmRelease(r.id)} disabled={mine || busyId === r.id} title={mine ? 'Another administrator must confirm' : undefined}>
                        <Check size={15} /> {mine ? 'Needs another admin' : 'Confirm'}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => cancelRelease(r.id)} disabled={busyId === r.id}><X size={15} /> Cancel</Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </Container>
      {dialog}
    </>
  );
}
