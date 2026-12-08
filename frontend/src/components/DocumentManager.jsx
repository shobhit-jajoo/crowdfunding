import { useEffect, useRef, useState } from 'react';
import { FilePlus2, Trash2, Loader2, Download, FileText, Lock } from 'lucide-react';
import { api, authHeader } from '../lib/api.js';
import { formatBytes } from '../lib/hash.js';
import { Button, Hash } from './ui/primitives.jsx';

export const DOC_TYPES = [
  ['estimate', 'Cost estimate'], ['invoice', 'Invoice / bill'], ['medical', 'Medical record'],
  ['registration', 'Registration certificate'], ['report', 'Report'], ['photo_evidence', 'Photo evidence'], ['other', 'Other'],
];
const MAX_MB = 10;

// Owner view on the edit page: upload/remove encrypted evidence while the campaign is a draft.
export default function DocumentManager({ campaignId, editable }) {
  const [docs, setDocs] = useState(null);
  const [label, setLabel] = useState('');
  const [type, setType] = useState('estimate');
  const [state, setState] = useState({ busy: false, error: '' });
  const fileRef = useRef(null);

  useEffect(() => {
    api.get(`/campaigns/${campaignId}/documents`).then((d) => setDocs(d.documents)).catch(() => setDocs([]));
  }, [campaignId]);

  const run = async (fn) => {
    setState({ busy: true, error: '' });
    try { await fn(); setState({ busy: false, error: '' }); } catch (e) { setState({ busy: false, error: e.message }); }
  };

  function onPick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_MB * 1024 * 1024) return setState({ busy: false, error: `Documents must be ${MAX_MB} MB or smaller` });
    run(async () => {
      const fd = new FormData();
      fd.append('label', label.trim());
      fd.append('doc_type', type);
      fd.append('file', file);
      const { document } = await api.upload(`/campaigns/${campaignId}/documents`, fd);
      setDocs((d) => [...d, document]);
      setLabel('');
    });
  }

  const remove = (id) => run(async () => {
    await api.del(`/campaigns/${campaignId}/documents/${id}`);
    setDocs((d) => d.filter((x) => x.id !== id));
  });

  if (docs === null) return <p className="text-sm text-muted">Loading documents…</p>;

  return (
    <section className="space-y-4">
      <div>
        <h2 className="font-display text-lg font-semibold">Supporting documents</h2>
        <p className="inline-flex items-start gap-1.5 text-sm text-muted">
          <Lock size={14} className="mt-0.5 shrink-0" />
          Evidence such as estimates or bills (PDF/JPEG/PNG, {MAX_MB} MB). Files are encrypted and only reviewers can open
          them; the public sees your description and a tamper-proof fingerprint recorded on the blockchain.
          Don't upload ID cards or anything you wouldn't want reviewers to see.
        </p>
      </div>
      {docs.length > 0 && <DocList docs={docs} campaignId={campaignId} onRemove={editable ? remove : null} busy={state.busy} />}
      {editable && (
        <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
          <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} placeholder="Describe the document, e.g. Hospital cost estimate"
            className="h-10 rounded-lg border border-line bg-paper px-3 text-sm outline-none focus:border-brand" />
          <select value={type} onChange={(e) => setType(e.target.value)} className="h-10 rounded-lg border border-line bg-paper px-2 text-sm">
            {DOC_TYPES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
          <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,image/png" className="hidden" onChange={onPick} />
          <Button type="button" size="sm" variant="outline" disabled={state.busy || label.trim().length < 3} onClick={() => fileRef.current?.click()}>
            {state.busy ? <><Loader2 size={15} className="animate-spin" /> Encrypting…</> : <><FilePlus2 size={15} /> Add document</>}
          </Button>
        </div>
      )}
      {state.error && <p className="text-sm text-red-700">{state.error}</p>}
    </section>
  );
}

/** Shared list; download shown only when the API says the viewer may (owner/staff see original_name). */
export function DocList({ docs, campaignId, onRemove, busy }) {
  const typeLabel = Object.fromEntries(DOC_TYPES);
  async function download(doc) {
    const res = await fetch(`/api/campaigns/${campaignId}/documents/${doc.id}/download`, { headers: authHeader(), credentials: 'include' });
    if (!res.ok) return;
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: doc.original_name || 'document' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  return (
    <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
      {docs.map((d) => (
        <li key={d.id} className="flex items-start gap-3 px-4 py-3 text-sm">
          <FileText size={18} className="mt-0.5 shrink-0 text-brand" />
          <div className="min-w-0 flex-1">
            <p className="font-medium">{d.label}</p>
            <p className="text-xs text-muted">{typeLabel[d.doc_type] || d.doc_type} · {formatBytes(d.size_bytes)} · {d.chain?.status === 'committed' ? `on blockchain, block #${d.chain.block_number}` : 'blockchain anchoring pending'}</p>
            <p className="mt-0.5 text-xs">SHA-256: <Hash value={d.sha256} chars={12} /></p>
          </div>
          {d.original_name && (
            <button type="button" title="Download (decrypted)" aria-label="Download" onClick={() => download(d)} className="grid h-8 w-8 place-items-center rounded-md hover:bg-brand-50"><Download size={15} /></button>
          )}
          {onRemove && (
            <button type="button" title="Remove" aria-label="Remove document" disabled={busy} onClick={() => onRemove(d.id)} className="grid h-8 w-8 place-items-center rounded-md hover:bg-brand-50 disabled:opacity-40"><Trash2 size={15} /></button>
          )}
        </li>
      ))}
    </ul>
  );
}
