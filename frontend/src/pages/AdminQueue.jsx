import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { Container, Button } from '../components/ui/primitives.jsx';
import { PageHeader, EmptyState } from './_shared.jsx';
import { formatINR, formatDate, CATEGORY_LABELS } from '../lib/format.js';

export default function AdminQueue() {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = () => { setError(''); api.get('/campaigns/pending').then((d) => setList(d.campaigns)).catch((e) => setError(e.message)); };
  useEffect(load, []);

  async function approve(id) {
    setBusyId(id);
    try { await api.post(`/campaigns/${id}/approve`); load(); }
    catch (e) { setError(e.message); }
    finally { setBusyId(null); }
  }
  async function reject(id) {
    const reason = window.prompt('Reason for rejection (shown to the creator):');
    if (!reason) return;
    setBusyId(id);
    try { await api.post(`/campaigns/${id}/reject`, { reason }); load(); }
    catch (e) { setError(e.message); }
    finally { setBusyId(null); }
  }

  return (
    <>
      <PageHeader title="Review queue" lead="Approve or reject campaigns submitted for review. Approving anchors a cryptographic commitment on the blockchain." />
      <Container className="py-10">
        {error && <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-red-700">{error}</p>}
        {list === null && !error && <p className="py-10 text-muted">Loading…</p>}
        {list && list.length === 0 && <EmptyState title="Queue is empty">No campaigns are waiting for review right now.</EmptyState>}
        {list && list.length > 0 && (
          <ul className="space-y-4">
            {list.map((c) => (
              <li key={c.id} className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm text-brand">{CATEGORY_LABELS[c.category]}</div>
                  <Link to={`/campaigns/${c.id}`} className="font-display font-semibold hover:text-brand">{c.title}</Link>
                  <p className="mt-0.5 text-sm text-muted">
                    {c.creator.name} · goal {formatINR(c.goal_amount)} · ends {formatDate(c.deadline)}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button onClick={() => approve(c.id)} size="sm" disabled={busyId === c.id}><Check size={15} /> Approve</Button>
                  <Button onClick={() => reject(c.id)} size="sm" variant="outline" disabled={busyId === c.id}><X size={15} /> Reject</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Container>
    </>
  );
}
