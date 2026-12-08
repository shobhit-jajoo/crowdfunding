import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileCheck2, FileX2, Upload, Loader2, ShieldCheck, Lock } from 'lucide-react';
import { api } from '../lib/api.js';
import { sha256OfFile, isSha256, formatBytes } from '../lib/hash.js';
import { Container, Button, Hash, VerifyBadge } from '../components/ui/primitives.jsx';
import { PageHeader } from './_shared.jsx';
import { formatDate } from '../lib/format.js';

const TYPE_LABELS = {
  medical: 'Medical record', invoice: 'Invoice / bill', estimate: 'Cost estimate', registration: 'Registration',
  photo_evidence: 'Photo evidence', report: 'Report', other: 'Document',
};

export default function Verify() {
  const [state, setState] = useState({ status: 'idle' }); // idle | hashing | checking | done | error
  const [manual, setManual] = useState('');
  const [drag, setDrag] = useState(false);
  const input = useRef(null);

  async function check(hash, fileInfo) {
    setState({ status: 'checking', hash, fileInfo });
    try {
      const result = await api.get(`/verify/sha256/${hash.toLowerCase()}`);
      setState({ status: 'done', hash, fileInfo, result });
    } catch (e) {
      setState({ status: 'error', message: e.message });
    }
  }

  async function onFile(file) {
    if (!file) return;
    setState({ status: 'hashing' });
    try {
      const hash = await sha256OfFile(file);
      await check(hash, { name: file.name, size: file.size });
    } catch {
      setState({ status: 'error', message: 'Could not read that file.' });
    }
  }

  const busy = state.status === 'hashing' || state.status === 'checking';

  return (
    <>
      <PageHeader
        title="Verify a document"
        lead="Check whether a file is exactly the one a campaign submitted as evidence: byte for byte, unaltered since it was recorded."
      />
      <Container className="max-w-3xl space-y-6 py-10">
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); onFile(e.dataTransfer.files?.[0]); }}
          className={`rounded-2xl border-2 border-dashed p-10 text-center transition-colors ${drag ? 'border-brand bg-brand-50' : 'border-line bg-surface'}`}
        >
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl bg-brand-50 text-brand">
            {busy ? <Loader2 className="animate-spin" size={24} /> : <Upload size={24} />}
          </span>
          <p className="mt-4 font-medium">{state.status === 'hashing' ? 'Computing fingerprint…' : state.status === 'checking' ? 'Checking the records…' : 'Drop a file here'}</p>
          <p className="mt-1 text-sm text-muted">or</p>
          <input ref={input} type="file" className="hidden" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
          <Button className="mt-3" variant="outline" size="sm" onClick={() => input.current?.click()} disabled={busy}>Choose a file</Button>
          <p className="mx-auto mt-5 inline-flex max-w-md items-start gap-2 text-left text-xs text-muted">
            <Lock size={14} className="mt-0.5 shrink-0" />
            Your file never leaves your device. Your browser computes its SHA-256 fingerprint and only that 64-character
            hash is sent for comparison.
          </p>
        </div>

        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => { e.preventDefault(); if (isSha256(manual)) check(manual.trim()); }}
        >
          <input
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            placeholder="…or paste a SHA-256 hash"
            className="h-10 flex-1 rounded-lg border border-line bg-paper px-3 font-mono text-sm outline-none focus:border-brand"
            spellCheck={false}
          />
          <Button type="submit" size="sm" disabled={busy || !isSha256(manual)}>Check hash</Button>
        </form>

        {state.status === 'error' && <p className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{state.message}</p>}
        {state.status === 'done' && <Result {...state} />}

        <ReceiptCheck />
      </Container>
    </>
  );
}

function Result({ hash, fileInfo, result }) {
  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-line bg-surface p-4 text-sm">
        {fileInfo && <p className="text-muted">{fileInfo.name} · {formatBytes(fileInfo.size)}</p>}
        <p className="mt-1">SHA-256: <Hash value={hash} chars={16} /></p>
      </div>

      {!result.found ? (
        <div className="flex gap-3 rounded-xl border border-line bg-surface p-5">
          <FileX2 className="shrink-0 text-muted" size={22} />
          <div>
            <p className="font-medium">No match</p>
            <p className="mt-1 text-sm text-muted">
              This exact file isn't recorded as evidence for any public campaign. Even a one-byte change produces a
              completely different fingerprint, so an edited copy of a real document will not match.
            </p>
          </div>
        </div>
      ) : (
        result.matches.map((m) => (
          <div key={m.document_id} className="rounded-xl border border-line bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="inline-flex items-center gap-2 font-medium"><FileCheck2 size={18} className="text-verify" /> Match found: {m.label}</p>
              {m.verified_on_chain
                ? <VerifyBadge state="verified"><ShieldCheck size={13} /> Verified on blockchain</VerifyBadge>
                : <VerifyBadge state="pending">{m.chain.status === 'committed' ? 'Recorded on blockchain' : 'Blockchain anchoring pending'}</VerifyBadge>}
            </div>
            <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              <dt className="text-muted">Campaign</dt><dd><Link to={`/campaigns/${m.campaign.id}`} className="text-brand hover:underline">{m.campaign.title}</Link></dd>
              <dt className="text-muted">Type</dt><dd>{TYPE_LABELS[m.doc_type] || m.doc_type}</dd>
              <dt className="text-muted">Submitted</dt><dd>{formatDate(m.uploaded_at)}</dd>
              {m.chain.block_number != null && (<><dt className="text-muted">Block</dt><dd>#{m.chain.block_number}</dd></>)}
              {m.chain.tx_id && (<><dt className="text-muted">Transaction</dt><dd><Hash value={m.chain.tx_id} /></dd></>)}
            </dl>
            {!m.verified_on_chain && <p className="mt-3 text-xs text-muted">{result.message}</p>}
          </div>
        ))
      )}
    </section>
  );
}

// Verify a signed donation receipt (the JSON file donors download after giving).
function ReceiptCheck() {
  const [text, setText] = useState('');
  const [out, setOut] = useState(null);
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  async function verify(raw) {
    setError(''); setOut(null);
    let parsed;
    try { parsed = JSON.parse(raw); } catch { return setError('That is not a valid receipt file.'); }
    try { setOut(await api.post('/verify/receipt', { receipt: parsed.receipt, signature: parsed.signature })); }
    catch (e) { setError(e.message); }
  }

  return (
    <section className="mt-10 rounded-2xl border border-line bg-surface p-6">
      <h2 className="inline-flex items-center gap-2 font-display text-lg font-semibold"><ShieldCheck size={18} className="text-brand" /> Verify a donation receipt</h2>
      <p className="mt-1 text-sm text-muted">
        Receipts are digitally signed by FundTrace (Ed25519). Load a receipt file to check the signature and that it still
        matches the donation record. You can also verify offline with our public key at <code>/api/keys</code>.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden"
          onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { const t = await f.text(); setText(t); verify(t); } }} />
        <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}>Load receipt file</Button>
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder="…or paste the receipt JSON"
        className="mt-3 w-full rounded-lg border border-line bg-paper px-3 py-2 font-mono text-xs outline-none focus:border-brand" />
      <Button size="sm" className="mt-2" disabled={!text.trim()} onClick={() => verify(text)}>Verify receipt</Button>
      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
      {out && (
        <p className={`mt-3 rounded-lg px-4 py-3 text-sm ${out.valid ? 'bg-verify-50 text-verify' : 'bg-red-50 text-red-700'}`}>
          {out.valid ? <FileCheck2 size={15} className="mr-1.5 inline" /> : <FileX2 size={15} className="mr-1.5 inline" />}
          {out.message}
        </p>
      )}
    </section>
  );
}
