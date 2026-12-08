import { useEffect, useState } from 'react';
import { Boxes, CheckCircle2, ShieldAlert, Loader2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { Button, VerifyBadge, Hash } from './ui/primitives.jsx';

// Shows the blockchain record for a campaign. The "verified" badge is shown ONLY when a live
// verification against Fabric succeeds — never from the DB record alone.
export default function ChainPanel({ campaignId }) {
  const [record, setRecord] = useState(null);
  const [state, setState] = useState('loading'); // loading | none | present | error
  const [verify, setVerify] = useState({ status: 'idle' }); // idle | checking | verified | mismatch | error
  const [msg, setMsg] = useState('');

  useEffect(() => {
    let active = true;
    api.get(`/campaigns/${campaignId}/chain`)
      .then((d) => { if (!active) return; if (d.record) { setRecord(d.record); setState('present'); } else setState('none'); })
      .catch((e) => { if (active) setState(e.status === 404 ? 'none' : 'error'); });
    return () => { active = false; };
  }, [campaignId]);

  async function runVerify() {
    setVerify({ status: 'checking' }); setMsg('');
    try {
      const d = await api.get(`/campaigns/${campaignId}/verify`);
      setVerify({ status: d.verified ? 'verified' : 'mismatch' });
      setMsg(d.message || '');
    } catch (e) {
      setVerify({ status: 'error' });
      setMsg(e.message);
    }
  }

  if (state === 'loading' || state === 'error') return null;

  return (
    <div className="rounded-2xl border border-line bg-surface p-6">
      <div className="flex items-center justify-between">
        <h3 className="inline-flex items-center gap-2 font-display font-semibold"><Boxes size={18} className="text-brand" /> On-chain record</h3>
        {verify.status === 'verified' && <VerifyBadge state="verified"><CheckCircle2 size={13} /> Verified</VerifyBadge>}
      </div>

      {state === 'none' && (
        <p className="mt-3 text-sm text-muted">
          Not yet anchored on the blockchain. A cryptographic commitment is recorded when the campaign is approved.
        </p>
      )}

      {state === 'present' && record && (
        <>
          <dl className="mt-4 divide-y divide-line rounded-xl border border-line text-sm">
            <Row label="Event">{record.record_type}</Row>
            <Row label="Status">{record.commit_status}</Row>
            {record.fabric_tx_id && <Row label="Transaction"><Hash value={record.fabric_tx_id} /></Row>}
            {record.block_number != null && <Row label="Block">#{record.block_number}</Row>}
            <Row label="Payload (SHA-256)"><Hash value={record.payload_sha256} /></Row>
          </dl>

          {record.commit_status === 'committed' ? (
            <Button onClick={runVerify} variant="outline" size="sm" className="mt-4 w-full" disabled={verify.status === 'checking'}>
              {verify.status === 'checking' ? <><Loader2 size={15} className="animate-spin" /> Verifying…</> : 'Verify against Fabric'}
            </Button>
          ) : (
            <p className="mt-3 inline-flex items-center gap-2 text-sm text-signal"><ShieldAlert size={14} /> Commit {record.commit_status} — awaiting the blockchain.</p>
          )}

          {verify.status === 'mismatch' && <p className="mt-3 text-sm text-red-700">Verification failed — the record does not match the ledger. {msg}</p>}
          {verify.status === 'error' && <p className="mt-3 text-sm text-red-700">{msg}</p>}
          {verify.status === 'verified' && <p className="mt-3 text-sm text-verify">This record matches its commitment on the Fabric ledger. {msg}</p>}
        </>
      )}
    </div>
  );
}

function Row({ label, children }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right font-medium text-ink">{children}</dd>
    </div>
  );
}
