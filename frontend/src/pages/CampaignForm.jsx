import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { Container, Button } from '../components/ui/primitives.jsx';
import { PageHeader } from './_shared.jsx';
import { CATEGORY_LABELS } from '../lib/format.js';
import ImageManager from '../components/ImageManager.jsx';
import DocumentManager from '../components/DocumentManager.jsx';
import MilestonePlanner from '../components/MilestonePlanner.jsx';

const EMPTY = { title: '', summary: '', description: '', category: 'education', goal_amount: '', deadline: '' };

export default function CampaignForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const [form, setForm] = useState(EMPTY);
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);

  useEffect(() => {
    if (!editing) return;
    api.get(`/campaigns/${id}`).then(({ campaign: c }) => {
      setStatus(c.status);
      setForm({
        title: c.title, summary: c.summary, description: c.description,
        category: c.category, goal_amount: c.goal_amount,
        deadline: c.deadline ? c.deadline.slice(0, 10) : '',
      });
    }).catch((e) => setError(e.message));
  }, [editing, id]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true); setError(''); setFieldErrors({});
    const payload = { ...form, goal_amount: Number(form.goal_amount) };
    try {
      const res = editing ? await api.patch(`/campaigns/${id}`, payload) : await api.post('/campaigns', payload);
      // New campaigns go straight to editing so the creator can add photos before submitting.
      navigate(editing ? `/campaigns/${res.campaign.id}` : `/campaigns/${res.campaign.id}/edit`);
    } catch (err) {
      if (err.details) setFieldErrors(err.details);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title={editing ? 'Edit campaign' : 'Start a campaign'} lead="Describe your cause and set a funding goal. Submit it for review when you're ready." />
      <Container className="max-w-2xl py-10">
        <form className="space-y-5" onSubmit={onSubmit} noValidate>
          <Field label="Title" value={form.title} onChange={set('title')} error={fieldErrors.title} placeholder="A clear, specific title" />
          <Field label="Short summary" value={form.summary} onChange={set('summary')} error={fieldErrors.summary} placeholder="One line donors see first" />
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-ink-700">Description</span>
            <textarea rows={7} value={form.description} onChange={set('description')}
              className={`w-full rounded-lg border bg-paper px-3.5 py-2.5 outline-none focus:bg-surface ${fieldErrors.description ? 'border-red-400' : 'border-line focus:border-brand'}`}
              placeholder="Explain the cause, how funds will be used, and the plan." />
            {fieldErrors.description && <span className="mt-1 block text-xs text-red-600">{fieldErrors.description[0]}</span>}
          </label>
          <div className="grid gap-5 sm:grid-cols-3">
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-ink-700">Category</span>
              <select value={form.category} onChange={set('category')} className="h-11 w-full rounded-lg border border-line bg-paper px-3 outline-none focus:border-brand focus:bg-surface">
                {Object.entries(CATEGORY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <Field label="Goal (₹)" type="number" value={form.goal_amount} onChange={set('goal_amount')} error={fieldErrors.goal_amount} placeholder="250000" />
            <Field label="Deadline" type="date" value={form.deadline} onChange={set('deadline')} error={fieldErrors.deadline} />
          </div>
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div className="flex gap-3">
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Create campaign'}</Button>
            <Button type="button" variant="ghost" onClick={() => navigate(-1)}>Cancel</Button>
          </div>
        </form>
        {editing && status && (
          <div className="mt-10 border-t border-line pt-8">
            <ImageManager campaignId={id} editable={['draft', 'rejected'].includes(status)} />
            <div className="mt-10"><MilestonePlanner campaignId={id} editable={['draft', 'rejected'].includes(status)} /></div>
            <div className="mt-10"><DocumentManager campaignId={id} editable={['draft', 'rejected'].includes(status)} /></div>
          </div>
        )}
        {!editing && <p className="mt-6 text-sm text-muted">After creating the campaign you can add photos, a milestone plan and supporting documents.</p>}
      </Container>
    </>
  );
}

function Field({ label, error, ...props }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-ink-700">{label}</span>
      <input {...props} className={`h-11 w-full rounded-lg border bg-paper px-3.5 outline-none focus:bg-surface ${error ? 'border-red-400' : 'border-line focus:border-brand'}`} />
      {error && <span className="mt-1 block text-xs text-red-600">{Array.isArray(error) ? error[0] : error}</span>}
    </label>
  );
}
