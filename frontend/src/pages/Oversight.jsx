import { useEffect, useState, lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { Activity, Scale, ScrollText, RefreshCw, CheckCircle2, AlertTriangle, Loader2, Flag } from 'lucide-react';
import { api } from '../lib/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Container, Button, Hash } from '../components/ui/primitives.jsx';
import { PageHeader } from './_shared.jsx';
import { formatINR } from '../lib/format.js';
import { useStepUp } from '../components/StepUp.jsx';
const PlatformCharts = lazy(() => import('../components/charts/PlatformCharts.jsx'));

const ORG = { PlatformMSP: 'Platform', VerificationMSP: 'Campaign Verification', AuditorMSP: 'Independent Auditor' };
const rupees = (paise) => formatINR(Math.round(Number(paise) / 100));

/** Administrators and auditors: blockchain health, money reconciliation, audit-log anchors, risk flags. */
export default function Oversight() {
  const { user } = useAuth();
  return (
    <>
      <PageHeader title="Oversight" lead="Independent checks across the platform: is the blockchain reachable, does the money add up, and has the audit log been tampered with?" />
      <Container className="grid gap-6 py-10 lg:grid-cols-2">
        <Suspense fallback={<div className="h-40 rounded-2xl border border-line bg-surface lg:col-span-2" />}><PlatformCharts /></Suspense>
        <ChainStatus canAct={user.role === 'administrator'} />
        <Reconcile />
        <AuditAnchors />
        <Flagged />
        {user.role === 'administrator' && <Refund />}
      </Container>
    </>
  );
}

function Card({ icon: Icon, title, action, children }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="inline-flex items-center gap-2 font-display text-lg font-semibold"><Icon size={18} className="text-brand" /> {title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Ok({ ok, yes, no }) {
  return ok
    ? <p className="inline-flex items-center gap-1.5 text-sm font-medium text-verify"><CheckCircle2 size={15} /> {yes}</p>
    : <p className="inline-flex items-center gap-1.5 text-sm font-medium text-red-700"><AlertTriangle size={15} /> {no}</p>;
}

function useFetch(path) {
  const [state, setState] = useState({ data: null, error: '', busy: true });
  const load = () => {
    setState((s) => ({ ...s, busy: true }));
    api.get(path).then((data) => setState({ data, error: '', busy: false })).catch((e) => setState({ data: null, error: e.message, busy: false }));
  };
  useEffect(load, [path]);
  return [state, load];
}

const Refresh = ({ onClick, busy }) => (
  <Button size="sm" variant="ghost" onClick={onClick} disabled={busy} aria-label="Refresh">{busy ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />}</Button>
);

function ChainStatus({ canAct }) {
  const [{ data: s, error, busy }, load] = useFetch('/admin/chain/status');
  const [retry, setRetry] = useState('');
  async function runRetry() {
    setRetry('…');
    try { const r = await api.post('/admin/chain/retry'); setRetry(r.skipped ? `Skipped: ${r.skipped.replace('_', ' ')}` : `Attempted ${r.attempted}, committed ${r.committed}, failed ${r.failed}`); load(); }
    catch (e) { setRetry(e.message); }
  }
  return (
    <Card icon={Activity} title="Blockchain sync" action={<Refresh onClick={load} busy={busy} />}>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {s && (
        <div className="space-y-4 text-sm">
          {s.enabled ? <Ok ok={s.healthy} yes={s.message} no={s.message} /> : <p className="text-signal">{s.message}</p>}
          {s.orgs.length > 0 && (
            <ul className="divide-y divide-line rounded-xl border border-line">
              {s.orgs.map((o) => (
                <li key={o.org} className="flex items-center justify-between px-4 py-2">
                  <span>{ORG[o.mspId] || o.mspId}</span>
                  <span className={o.ok ? 'text-verify' : 'text-red-700'}>{o.ok ? `reachable · ${o.latencyMs} ms` : 'unreachable'}</span>
                </li>
              ))}
            </ul>
          )}
          {s.height != null && <p className="text-muted">Chain height {s.height} · <Link to="/explorer" className="text-brand hover:underline">open explorer</Link></p>}
          <div>
            <p className="font-medium">Waiting to be written: {s.backlog.total}</p>
            {s.backlog.records.length > 0 && (
              <ul className="mt-1 text-xs text-muted">
                {s.backlog.records.map((r) => <li key={`${r.record_type}-${r.commit_status}`}>{r.n} × {r.record_type.replace(/_/g, ' ')} ({r.commit_status}, up to {r.max_attempts} attempts)</li>)}
              </ul>
            )}
            <p className="mt-1 text-xs text-muted">Waiting records are retried automatically with increasing delays (2 min up to 1 h).</p>
          </div>
          {canAct && <div className="flex items-center gap-3"><Button size="sm" variant="outline" onClick={runRetry}>Retry now</Button>{retry && <span className="text-xs text-muted">{retry}</span>}</div>}
        </div>
      )}
    </Card>
  );
}

function Reconcile() {
  const [{ data: r, error, busy }, load] = useFetch('/admin/reconcile');
  return (
    <Card icon={Scale} title="Money reconciliation" action={<Refresh onClick={load} busy={busy} />}>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {r && (
        <div className="space-y-2 text-sm">
          <Ok ok={r.ok} yes="Donations, ledger, campaign totals and payouts all agree." no="Discrepancies found — see below (an alert was raised)." />
          <Ok ok={r.ledger_chain.ok} yes="Money ledger hash chain intact." no={`Money ledger chain broken at entry ${r.ledger_chain.brokenAtSeq}`} />
          <Ok ok={r.audit_chain.ok} yes="Audit log hash chain intact." no={`Audit log chain broken at entry ${r.audit_chain.brokenAtSeq}`} />
          <p className="text-muted">{r.campaigns_checked} campaign(s) checked.</p>
          {r.mismatches.map((m) => (
            <p key={m.campaign_id} className="rounded-lg bg-red-50 px-3 py-2 text-red-700">{m.title}: raised {rupees(m.raised_paise)}, ledger {rupees(m.ledger_paise)}, donations {rupees(m.donations_paise)}</p>
          ))}
          {r.release_mismatches.map((m) => (
            <p key={m.campaign_id} className="rounded-lg bg-red-50 px-3 py-2 text-red-700">{m.title}: payouts confirmed {rupees(m.confirmed_releases_paise)}, ledger {rupees(m.ledger_released_paise)}{m.over_released ? ' — MORE RELEASED THAN RAISED' : ''}</p>
          ))}
        </div>
      )}
    </Card>
  );
}

function AuditAnchors() {
  const [{ data: v, error, busy }, load] = useFetch('/admin/audit/anchors?limit=5');
  const [msg, setMsg] = useState('');
  async function anchorNow() {
    setMsg('…');
    try { const r = await api.post('/admin/audit/anchor'); setMsg(r.anchored ? `Anchored entry ${r.anchor.seq}` : `Not anchored: ${r.reason}`); load(); }
    catch (e) { setMsg(e.message); }
  }
  return (
    <Card icon={ScrollText} title="Audit-log anchors" action={<Refresh onClick={load} busy={busy} />}>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {v && (
        <div className="space-y-2 text-sm">
          <Ok ok={v.ok} yes="The audit log matches what the Independent Auditor recorded on the blockchain." no="The audit log does NOT match its blockchain anchors." />
          {v.rollback_detected && <p className="text-red-700">The log is shorter than the last anchored point (entries removed).</p>}
          {v.stream_reset_detected && <p className="text-red-700">The ledger holds anchors of an earlier audit log that no longer exists here (history rewritten).</p>}
          {!v.ledger_checked && <p className="text-signal">The blockchain could not be read, so only the local hash chain was checked.</p>}
          {v.ledger_latest && <p className="text-muted">Latest on-chain anchor: entry {v.ledger_latest.seq}, signed by {ORG[v.ledger_latest.signed_by_org] || v.ledger_latest.signed_by_org}, head <Hash value={v.ledger_latest.head_hash} chars={8} /></p>}
          <ul className="text-xs text-muted">
            {v.anchors.map((a) => (
              <li key={a.id}>entry {a.seq} · block #{a.block_number} · {a.db_match ? 'matches DB' : 'DB MISMATCH'}{a.on_chain_match === false ? ' · LEDGER MISMATCH' : ''}</li>
            ))}
          </ul>
          <div className="flex items-center gap-3 pt-1"><Button size="sm" variant="outline" onClick={anchorNow}>Anchor now</Button>{msg && <span className="text-xs text-muted">{msg}</span>}</div>
        </div>
      )}
    </Card>
  );
}

function Flagged() {
  const [{ data, error, busy }, load] = useFetch('/admin/donations/flagged');
  return (
    <Card icon={Flag} title="Flagged donations" action={<Refresh onClick={load} busy={busy} />}>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {data && data.donations.length === 0 && <p className="text-sm text-muted">No donations are flagged by the fraud checks.</p>}
      {data && data.donations.length > 0 && (
        <ul className="divide-y divide-line text-sm">
          {data.donations.slice(0, 20).map((d) => (
            <li key={d.id} className="flex justify-between gap-3 py-2">
              <Link to={`/campaigns/${d.campaign_id}`} className="truncate hover:text-brand">{d.campaign_title || d.campaign_id}</Link>
              <span>{formatINR(d.amount)} · {d.status} · <code className="font-mono text-xs" title="Donation id">{d.id.slice(0, 8)}…</code></span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Refund() {
  const [id, setId] = useState('');
  const [reason, setReason] = useState('');
  const [state, setState] = useState({ busy: false, error: '', done: null });
  const { withReauth, dialog } = useStepUp();
  const valid = /^[0-9a-f-]{36}$/i.test(id.trim()) && reason.trim().length >= 5;
  async function submit(e) {
    e.preventDefault();
    if (!window.confirm("Refund this donation in full to the donor's original payment method?")) return;
    setState({ busy: true, error: '', done: null });
    try {
      const { refund } = await withReauth(() => api.post(`/admin/donations/${id.trim()}/refund`, { reason: reason.trim() }));
      setState({ busy: false, error: '', done: refund }); setId(''); setReason('');
    } catch (err) { setState({ busy: false, error: err.message === 'Cancelled' ? '' : err.message, done: null }); }
  }
  return (
    <Card icon={Scale} title="Refund a donation">
      <form onSubmit={submit} className="space-y-3 text-sm">
        <p className="text-muted">Returns the full amount through Razorpay to the original payment method only. Refused if the money is already paid out.
          The donation id is on the donor's receipt and in the flagged list.</p>
        <input value={id} onChange={(e) => setId(e.target.value)} placeholder="Donation id" className="h-10 w-full rounded-lg border border-line bg-paper px-3 font-mono text-xs outline-none focus:border-brand" />
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="Reason (kept in the audit trail)" className="h-10 w-full rounded-lg border border-line bg-paper px-3 outline-none focus:border-brand" />
        <Button size="sm" type="submit" disabled={state.busy || !valid}>Refund</Button>
        {state.error && <p className="text-red-700">{state.error}</p>}
        {state.done && <p className="text-verify">Refunded {formatINR(state.done.amount)} (Razorpay {state.done.refund_id}, {state.done.provider_status}).</p>}
      </form>
      {dialog}
    </Card>
  );
}
