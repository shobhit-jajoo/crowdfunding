import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Boxes, Link2, Link2Off, Search, CheckCircle2, AlertTriangle, ChevronRight, Loader2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { Container, Button, Hash, VerifyBadge } from '../components/ui/primitives.jsx';
import { PageHeader, EmptyState } from './_shared.jsx';

const ORG = { PlatformMSP: 'Platform', VerificationMSP: 'Campaign Verification', AuditorMSP: 'Independent Auditor', OrdererMSP: 'Ordering service' };
const KIND = {
  campaign_registered: 'Campaign approval', donation_proof: 'Donation proof', document_hash: 'Document fingerprint',
  milestone_submitted: 'Milestone submission', milestone_approved: 'Milestone approved', milestone_rejected: 'Milestone changes requested',
  fund_transfer_ref: 'Payout reference', campaign_completed: 'Campaign completed', merkle_root: 'Donation batch (Merkle root)', audit_head: 'Audit-log anchor',
};
const when = (t) => (t ? new Date(t).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'medium' }) : '—');

/**
 * Public ledger explorer. Everything here is read from the Fabric peers by the backend, which decodes each
 * block and RECOMPUTES its header hash and data hash, so the "linked" marks are checked, not trusted.
 */
export default function Explorer() {
  const [params, setParams] = useSearchParams();
  const [summary, setSummary] = useState(null);
  const [page, setPage] = useState(null);
  const [offline, setOffline] = useState('');
  const [query, setQuery] = useState('');
  const selectedBlock = params.get('block');
  const selectedTx = params.get('tx');

  const loadPage = useCallback((before) => {
    api.get(`/explorer/blocks?limit=10${before != null ? `&before=${before}` : ''}`)
      .then((d) => setPage((p) => (before != null && p ? { ...d, blocks: [...p.blocks, ...d.blocks] } : d)))
      .catch((e) => setOffline(e.message));
  }, []);

  useEffect(() => {
    api.get('/explorer/summary').then(setSummary).catch((e) => setOffline(e.message));
    loadPage();
  }, [loadPage]);

  function search(e) {
    e.preventDefault();
    const q = query.trim().toLowerCase();
    if (/^\d+$/.test(q)) setParams({ block: q });
    else if (/^[0-9a-f]{64}$/.test(q)) setParams({ tx: q });
  }

  return (
    <>
      <PageHeader
        title="Ledger explorer"
        lead="The blocks behind FundTrace, read live from the Hyperledger Fabric network. Each block's hash is recomputed here and checked against the next block's link."
      />
      <Container className="space-y-8 py-10">
        {offline && !summary && (
          <EmptyState icon={Boxes} title="The ledger is not reachable right now">
            {offline} Records created meanwhile are kept and written to the blockchain automatically once it is back.
          </EmptyState>
        )}
        {summary && <Summary s={summary} />}
        {summary && (
          <form onSubmit={search} className="flex gap-2">
            <div className="relative flex-1">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Block number or transaction id"
                className="h-11 w-full rounded-lg border border-line bg-surface pl-9 pr-3 text-sm outline-none focus:border-brand" />
            </div>
            <Button type="submit" variant="outline">Look up</Button>
          </form>
        )}
        {selectedTx && <TxDetail txId={selectedTx} onClose={() => setParams({})} />}
        {selectedBlock != null && !selectedTx && <BlockDetail number={Number(selectedBlock)} onClose={() => setParams({})} onTx={(tx) => setParams({ tx })} />}
        {page && (
          <section>
            <h2 className="mb-3 font-display text-xl font-semibold">Latest blocks</h2>
            <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
              {page.blocks.map((b) => (
                <li key={b.number}>
                  <button type="button" onClick={() => setParams({ block: String(b.number) })}
                    className="flex w-full items-center gap-4 px-5 py-3 text-left text-sm hover:bg-brand-50/40">
                    <span className="w-16 font-display font-semibold">#{b.number}</span>
                    <span className="hidden w-44 text-muted sm:block">{when(b.timestamp)}</span>
                    <span className="min-w-0 flex-1 truncate text-ink-700">{b.functions.join(', ') || 'channel configuration'}</span>
                    <span className="hidden md:block"><Hash value={b.hash} chars={8} /></span>
                    <LinkMark ok={b.links_to_previous && b.data_hash_valid} />
                    <ChevronRight size={16} className="text-muted" />
                  </button>
                </li>
              ))}
            </ul>
            {page.next_before != null && (
              <Button variant="ghost" size="sm" className="mt-3" onClick={() => loadPage(page.blocks.at(-1).number)}>Older blocks</Button>
            )}
          </section>
        )}
      </Container>
    </>
  );
}

function LinkMark({ ok }) {
  return ok
    ? <span title="Hash link to the previous block verified" className="text-verify"><Link2 size={16} /></span>
    : <span title="Hash link does NOT verify" className="text-red-600"><Link2Off size={16} /></span>;
}

function Summary({ s }) {
  return (
    <section className="grid gap-4 md:grid-cols-3">
      <div className="rounded-2xl border border-line bg-surface p-5">
        <p className="text-sm text-muted">Chain height</p>
        <p className="mt-1 font-display text-3xl font-semibold">{s.height}</p>
        <p className="mt-1 text-xs text-muted">channel <code className="font-mono">{s.channel}</code> · chaincode <code className="font-mono">{s.chaincode}</code></p>
      </div>
      <div className="rounded-2xl border border-line bg-surface p-5">
        <p className="text-sm text-muted">Latest block hash</p>
        <p className="mt-2"><Hash value={s.current_block_hash} chars={14} /></p>
        <div className="mt-2">
          {s.head_hash_matches
            ? <VerifyBadge state="verified"><CheckCircle2 size={13} /> Recomputed hash matches the peer</VerifyBadge>
            : <VerifyBadge state="none"><AlertTriangle size={13} /> Recomputed hash differs</VerifyBadge>}
        </div>
      </div>
      <div className="rounded-2xl border border-line bg-surface p-5">
        <p className="text-sm text-muted">Organizations</p>
        <ul className="mt-1 text-sm">{s.organizations.map((o) => <li key={o}>{ORG[o] || o} <span className="text-xs text-muted">({o})</span></li>)}</ul>
        <p className="mt-2 text-xs text-muted">Every write needs endorsements from 2 of the 3 organizations, and each kind of record can only be written by the organization responsible for it.</p>
      </div>
    </section>
  );
}

function useLoad(path) {
  const [state, setState] = useState({ data: null, error: '' });
  useEffect(() => {
    setState({ data: null, error: '' });
    api.get(path).then((data) => setState({ data, error: '' })).catch((e) => setState({ data: null, error: e.message }));
  }, [path]);
  return state;
}

function Panel({ title, onClose, children }) {
  return (
    <section className="rounded-2xl border border-brand/30 bg-surface p-5">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="font-display text-lg font-semibold">{title}</h2>
        <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
      </div>
      {children}
    </section>
  );
}

function BlockDetail({ number, onClose, onTx }) {
  const { data: b, error } = useLoad(`/explorer/blocks/${number}`);
  return (
    <Panel title={`Block #${number}`} onClose={onClose}>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {!b && !error && <p className="inline-flex items-center gap-2 text-sm text-muted"><Loader2 size={14} className="animate-spin" /> Reading the ledger…</p>}
      {b && (
        <>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
            <dt className="text-muted">Block hash</dt><dd><Hash value={b.hash} chars={20} /></dd>
            <dt className="text-muted">Previous hash</dt><dd>{b.previous_hash ? <Hash value={b.previous_hash} chars={20} /> : '— (genesis)'}</dd>
            <dt className="text-muted">Data hash</dt><dd><Hash value={b.data_hash} chars={20} /> {b.data_hash_valid ? <span className="text-xs text-verify">recomputed ✓</span> : <span className="text-xs text-red-600">mismatch</span>}</dd>
            <dt className="text-muted">Link</dt><dd className="inline-flex items-center gap-1.5"><LinkMark ok={b.links_to_previous} /> {b.links_to_previous ? 'matches the previous block' : 'does not match'}</dd>
          </dl>
          <h3 className="mt-5 text-sm font-semibold">Transactions ({b.transactions.length})</h3>
          <ul className="mt-2 space-y-2">
            {b.transactions.map((t, i) => (
              <li key={t.tx_id || i} className="rounded-xl border border-line px-4 py-3 text-sm">
                <TxSummary t={t} />
                {t.tx_id && <button type="button" onClick={() => onTx(t.tx_id)} className="mt-1 text-xs text-brand hover:underline">Transaction details</button>}
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

function TxSummary({ t }) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{t.function || t.type}{t.fundtrace ? ` — ${KIND[t.fundtrace.kind] || t.fundtrace.kind}` : ''}</span>
        <span className={`text-xs font-medium ${t.valid ? 'text-verify' : 'text-red-600'}`}>{t.validation}</span>
      </div>
      <p className="mt-1 text-xs text-muted">
        {when(t.timestamp)} · submitted by {ORG[t.submitter_msp] || t.submitter_msp || 'unknown'}
        {t.endorsed_by?.length > 0 && ` · endorsed by ${t.endorsed_by.map((o) => ORG[o] || o).join(' + ')}`}
      </p>
      {t.fundtrace?.campaign_id && (
        <p className="mt-1 text-xs">Proves a record of <Link to={`/campaigns/${t.fundtrace.campaign_id}`} className="text-brand hover:underline">{t.fundtrace.campaign_title}</Link></p>
      )}
    </>
  );
}

function TxDetail({ txId, onClose }) {
  const { data, error } = useLoad(`/explorer/tx/${txId}`);
  return (
    <Panel title="Transaction" onClose={onClose}>
      <p className="mb-3 text-xs"><Hash value={txId} chars={32} /></p>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {!data && !error && <p className="inline-flex items-center gap-2 text-sm text-muted"><Loader2 size={14} className="animate-spin" /> Reading the ledger…</p>}
      {data && (
        <>
          <TxSummary t={data.transaction} />
          <p className="mt-3 text-sm">In block <Link to={`/explorer?block=${data.block.number}`} className="text-brand hover:underline">#{data.block.number}</Link> (hash <Hash value={data.block.hash} chars={10} />)</p>
        </>
      )}
    </Panel>
  );
}
