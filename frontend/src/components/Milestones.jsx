import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Flag, CheckCircle2, XCircle, Clock, Banknote, Upload, Send, Loader2, Boxes } from 'lucide-react';
import { api } from '../lib/api.js';
import { formatINR, formatDate } from '../lib/format.js';
import { Button } from './ui/primitives.jsx';
import { DocList, DOC_TYPES } from './DocumentManager.jsx';
import { useStepUp } from './StepUp.jsx';

const STATUS = {
  planned: { label: 'Planned', cls: 'bg-slate-100 text-muted', icon: Clock },
  submitted: { label: 'Awaiting review', cls: 'bg-amber-50 text-signal', icon: Clock },
  under_review: { label: 'Under review', cls: 'bg-amber-50 text-signal', icon: Clock },
  approved: { label: 'Approved', cls: 'bg-verify-50 text-verify', icon: CheckCircle2 },
  rejected: { label: 'Changes requested', cls: 'bg-red-50 text-red-700', icon: XCircle },
  released: { label: 'Funds released', cls: 'bg-verify-50 text-verify', icon: Banknote },
};
const ORG = { PlatformMSP: 'Platform', VerificationMSP: 'Campaign Verification', AuditorMSP: 'Independent Auditor' };
const field = 'h-10 rounded-lg border border-line bg-paper px-3 text-sm outline-none focus:border-brand';

/**
 * Public milestone timeline on the campaign page. The creator submits evidence for the next milestone,
 * an administrator reviews it, and two different administrators record + confirm each payout.
 * Every step shows its ledger record (which organization signed it, in which block).
 */
export default function Milestones({ campaign, user, onCampaignChange }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const { withReauth, dialog } = useStepUp();

  const load = useCallback(() => {
    api.get(`/campaigns/${campaign.id}/milestones`).then(setData).catch((e) => setError(e.message));
  }, [campaign.id]);
  useEffect(load, [load]);

  if (error) return null;
  if (!data || data.milestones.length === 0) return null;

  const isOwner = user?.id === campaign.creator.id;
  const isAdmin = user?.role === 'administrator';
  const live = campaign.status === 'active';
  // the next milestone the creator may submit: the first one not yet approved/released
  const next = data.milestones.find((m) => !['approved', 'released'].includes(m.status));

  return (
    <section className="mt-10">
      <h2 className="inline-flex items-center gap-2 font-display text-xl font-semibold"><Flag size={18} className="text-brand" /> Milestones</h2>
      <p className="mt-1 text-sm text-muted">
        Funds are released one milestone at a time, only after a reviewer approves the evidence. Each step is recorded on the
        blockchain by the organization responsible for it.
      </p>
      <ol className="mt-5 space-y-4">
        {data.milestones.map((m) => (
          <MilestoneCard
            key={m.id} m={m} campaignId={campaign.id} onChange={() => { load(); onCampaignChange?.(); }} withReauth={withReauth}
            canSubmit={isOwner && live && next?.id === m.id && ['planned', 'rejected'].includes(m.status)}
            canReview={isAdmin && live && m.status === 'submitted'}
            canRelease={isAdmin && m.status === 'approved' && !m.release}
          />
        ))}
      </ol>
      {dialog}
    </section>
  );
}

function MilestoneCard({ m, campaignId, onChange, withReauth, canSubmit, canReview, canRelease }) {
  const s = STATUS[m.status] || STATUS.planned;
  const Icon = s.icon;
  return (
    <li className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-50 font-display text-sm font-semibold text-brand">{m.seq}</span>
          <div className="min-w-0">
            <h3 className="font-display font-semibold">{m.title}</h3>
            <p className="text-sm text-muted">Target {formatINR(m.target_amount)}{m.submission_count > 1 ? ` · submitted ${m.submission_count} times` : ''}</p>
          </div>
        </div>
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${s.cls}`}><Icon size={13} /> {s.label}</span>
      </div>
      {m.description && <p className="mt-3 text-sm text-ink-700">{m.description}</p>}
      {m.evidence_note && <p className="mt-3 rounded-lg bg-paper px-3 py-2 text-sm"><span className="font-medium">Creator's report:</span> {m.evidence_note}</p>}
      {m.status === 'rejected' && m.review_comment && (
        <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700"><span className="font-medium">Reviewer:</span> {m.review_comment}</p>
      )}
      {m.release && (
        <p className="mt-3 text-sm">
          <Banknote size={14} className="mr-1 inline text-verify" />
          {formatINR(m.release.amount)} via {m.release.method.replace('_', ' ')} —{' '}
          {m.release.status === 'confirmed' ? `confirmed ${formatDate(m.release.confirmed_at)}` : 'recorded, awaiting a second administrator'}
          {m.release.reference && <span className="text-muted"> · ref {m.release.reference}</span>}
        </p>
      )}
      {m.evidence.length > 0 && <div className="mt-4"><DocList docs={m.evidence} campaignId={campaignId} /></div>}
      <ChainSteps chain={m.chain} />
      {canSubmit && <SubmitForm m={m} campaignId={campaignId} onDone={onChange} />}
      {canReview && <ReviewForm m={m} campaignId={campaignId} onDone={onChange} />}
      {canRelease && <ReleaseForm m={m} campaignId={campaignId} onDone={onChange} withReauth={withReauth} />}
    </li>
  );
}

function ChainSteps({ chain }) {
  const steps = [['Submission', chain.submission], ['Decision', chain.decision], ['Payout reference', chain.transfer]].filter(([, r]) => r);
  if (!steps.length) return null;
  return (
    <ul className="mt-4 space-y-1.5 border-t border-line pt-3 text-xs text-muted">
      {steps.map(([label, r]) => (
        <li key={label} className="flex flex-wrap items-center gap-x-2">
          <Boxes size={13} className={r.status === 'committed' ? 'text-verify' : 'text-signal'} />
          <span className="font-medium text-ink-700">{label}</span>
          {r.status === 'committed' ? (
            <>
              signed by {ORG[r.signed_by_org] || r.signed_by_org} in{' '}
              <Link to={`/explorer?block=${r.block_number}`} className="text-brand hover:underline">block #{r.block_number}</Link>
            </>
          ) : (
            <span className="text-signal">waiting to be written to the blockchain (retried automatically)</span>
          )}
        </li>
      ))}
    </ul>
  );
}

function useAction(onDone) {
  const [state, setState] = useState({ busy: false, error: '' });
  const run = async (fn) => {
    setState({ busy: true, error: '' });
    try { await fn(); setState({ busy: false, error: '' }); onDone(); } catch (e) { setState({ busy: false, error: e.message === 'Cancelled' ? '' : e.message }); }
  };
  return [state, run];
}

function SubmitForm({ m, campaignId, onDone }) {
  const [note, setNote] = useState('');
  const [label, setLabel] = useState('');
  const [type, setType] = useState('invoice');
  const [state, run] = useAction(onDone);
  const fileRef = useRef(null);

  function onPick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    run(async () => {
      const fd = new FormData();
      fd.append('label', label.trim());
      fd.append('doc_type', type);
      fd.append('file', file);
      await api.upload(`/campaigns/${campaignId}/milestones/${m.id}/evidence`, fd);
      setLabel('');
    });
  }

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-dashed border-line p-4">
      <p className="text-sm font-medium">Report progress on this milestone</p>
      <p className="text-xs text-muted">Attach invoices, receipts or photos (PDF/JPEG/PNG, up to 5). Evidence is encrypted, only reviewers can open it, and it can't be removed once uploaded.</p>
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} placeholder="Describe the file, e.g. Supplier invoice" className={field} />
        <select value={type} onChange={(e) => setType(e.target.value)} className={field}>{DOC_TYPES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
        <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png" className="hidden" onChange={onPick} />
        <Button type="button" size="sm" variant="outline" disabled={state.busy || label.trim().length < 3} onClick={() => fileRef.current?.click()}><Upload size={15} /> Add evidence</Button>
      </div>
      <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="What was achieved? (shown publicly)"
        className="w-full rounded-lg border border-line bg-paper px-3 py-2 text-sm outline-none focus:border-brand" />
      <Button size="sm" disabled={state.busy || m.evidence.length === 0 || note.trim().length < 10}
        onClick={() => run(() => api.post(`/campaigns/${campaignId}/milestones/${m.id}/submit`, { note: note.trim() }))}>
        {state.busy ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />} Submit for review
      </Button>
      {m.evidence.length === 0 && <p className="text-xs text-muted">Add at least one evidence file first.</p>}
      {state.error && <p className="text-sm text-red-700">{state.error}</p>}
    </div>
  );
}

function ReviewForm({ m, campaignId, onDone }) {
  const [comment, setComment] = useState('');
  const [state, run] = useAction(onDone);
  const decide = (decision) => run(() => api.post(`/campaigns/${campaignId}/milestones/${m.id}/review`, { decision, comment: comment.trim() || undefined }));
  return (
    <div className="mt-4 space-y-3 rounded-xl border border-amber-200 bg-amber-50/40 p-4">
      <p className="text-sm font-medium">Review this milestone</p>
      <textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} placeholder="Comment (required when requesting changes; shown to the public)"
        className="w-full rounded-lg border border-line bg-paper px-3 py-2 text-sm outline-none focus:border-brand" />
      <div className="flex gap-2">
        <Button size="sm" disabled={state.busy} onClick={() => decide('approved')}><CheckCircle2 size={15} /> Approve</Button>
        <Button size="sm" variant="outline" disabled={state.busy || comment.trim().length < 5} onClick={() => decide('rejected')}><XCircle size={15} /> Request changes</Button>
      </div>
      <p className="text-xs text-muted">Your decision is recorded on the blockchain by the Campaign Verification organization.</p>
      {state.error && <p className="text-sm text-red-700">{state.error}</p>}
    </div>
  );
}

function ReleaseForm({ m, campaignId, onDone, withReauth }) {
  const [amount, setAmount] = useState(String(m.target_amount));
  const [method, setMethod] = useState('bank_transfer');
  const [reference, setReference] = useState('');
  const [state, run] = useAction(onDone);
  const valid = /^[A-Za-z0-9-]{6,64}$/.test(reference.trim()) && Number(amount) > 0;
  return (
    <div className="mt-4 space-y-3 rounded-xl border border-line bg-paper p-4">
      <p className="text-sm font-medium">Record the payout (step 1 of 2)</p>
      <p className="text-xs text-muted">
        Make the transfer through the bank or payout provider first, then record its reference (e.g. the UTR). A different
        administrator must confirm it before the milestone counts as released. FundTrace never moves money itself.
      </p>
      <div className="grid gap-2 sm:grid-cols-3">
        <input type="number" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} className={field} aria-label="Amount in rupees" />
        <select value={method} onChange={(e) => setMethod(e.target.value)} className={field}>
          <option value="bank_transfer">Bank transfer</option><option value="upi">UPI</option><option value="payout_api">Payout API</option>
        </select>
        <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={64} placeholder="Payout reference / UTR" className={field} />
      </div>
      <Button size="sm" disabled={state.busy || !valid}
        onClick={() => run(() => withReauth(() => api.post(`/campaigns/${campaignId}/milestones/${m.id}/release`, { amount: Number(amount), method, reference: reference.trim() })))}>
        <Banknote size={15} /> Record payout
      </Button>
      {state.error && <p className="text-sm text-red-700">{state.error}</p>}
    </div>
  );
}
