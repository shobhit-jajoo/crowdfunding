import { useCallback, useEffect, useState } from 'react';
import { Flag, Plus, Trash2, Loader2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { formatINR } from '../lib/format.js';
import { Button } from './ui/primitives.jsx';

const field = 'h-10 rounded-lg border border-line bg-paper px-3 text-sm outline-none focus:border-brand';

/**
 * Creator's milestone plan (draft/rejected campaigns). Optional, but if any milestone is planned the
 * targets must add up to the goal before the campaign can be submitted for review.
 */
export default function MilestonePlanner({ campaignId, editable }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ title: '', description: '', target_amount: '' });
  const [state, setState] = useState({ busy: false, error: '' });

  const load = useCallback(() => {
    api.get(`/campaigns/${campaignId}/milestones`).then(setData).catch((e) => setState({ busy: false, error: e.message }));
  }, [campaignId]);
  useEffect(load, [load]);

  const run = async (fn) => {
    setState({ busy: true, error: '' });
    try { await fn(); setState({ busy: false, error: '' }); load(); } catch (e) { setState({ busy: false, error: e.message }); }
  };

  if (!data) return <p className="text-sm text-muted">Loading milestones…</p>;
  const left = data.goal_amount - data.planned_amount;

  return (
    <section className="space-y-4">
      <div>
        <h2 className="inline-flex items-center gap-2 font-display text-lg font-semibold"><Flag size={17} className="text-brand" /> Milestones</h2>
        <p className="text-sm text-muted">
          Split the goal into stages. Donors see the plan, and money is released stage by stage only after a reviewer approves
          your evidence. Optional — but if you add milestones, their targets must add up to the goal.
        </p>
      </div>
      {data.milestones.length > 0 && (
        <ol className="divide-y divide-line rounded-xl border border-line bg-surface">
          {data.milestones.map((m) => (
            <li key={m.id} className="flex items-start gap-3 px-4 py-3 text-sm">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-50 text-xs font-semibold text-brand">{m.seq}</span>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{m.title}</p>
                {m.description && <p className="text-xs text-muted">{m.description}</p>}
              </div>
              <span className="font-display font-semibold">{formatINR(m.target_amount)}</span>
              {editable && (
                <button type="button" aria-label="Remove milestone" title="Remove" disabled={state.busy}
                  onClick={() => run(() => api.del(`/campaigns/${campaignId}/milestones/${m.id}`))}
                  className="grid h-8 w-8 place-items-center rounded-md hover:bg-brand-50 disabled:opacity-40"><Trash2 size={15} /></button>
              )}
            </li>
          ))}
        </ol>
      )}
      {data.milestones.length > 0 && (
        <p className={`text-sm ${data.fully_planned ? 'text-verify' : 'text-signal'}`}>
          Planned {formatINR(data.planned_amount)} of {formatINR(data.goal_amount)}
          {data.fully_planned ? ' — the plan covers the whole goal.' : ` — ${formatINR(left)} still to plan before you can submit.`}
        </p>
      )}
      {editable && data.milestones.length < 10 && (
        <form className="grid gap-2 sm:grid-cols-[1fr_9rem_auto]" onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            await api.post(`/campaigns/${campaignId}/milestones`, {
              title: form.title.trim(), description: form.description.trim() || undefined, target_amount: Number(form.target_amount),
            });
            setForm({ title: '', description: '', target_amount: '' });
          });
        }}>
          <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={140} placeholder="Milestone, e.g. Buy the first 100 lamps" className={field} />
          <input type="number" min="1" value={form.target_amount} onChange={(e) => setForm({ ...form, target_amount: e.target.value })} placeholder={left > 0 ? String(left) : 'Amount (₹)'} className={field} aria-label="Target in rupees" />
          <Button type="submit" size="sm" variant="outline" disabled={state.busy || form.title.trim().length < 3 || !(Number(form.target_amount) > 0)}>
            {state.busy ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />} Add
          </Button>
          <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={2000} placeholder="What will this stage deliver? (optional)" className={`${field} sm:col-span-3`} />
        </form>
      )}
      {state.error && <p className="text-sm text-red-700">{state.error}</p>}
    </section>
  );
}
