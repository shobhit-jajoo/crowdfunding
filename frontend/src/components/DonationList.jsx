import { useEffect, useState } from 'react';
import { HandHeart, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api.js';
import { formatINR, formatDate } from '../lib/format.js';
import { Hash } from './ui/primitives.jsx';
import { verifyMerkleProofInBrowser } from '../lib/merkle.js';

// Public list of captured donations. Each row can be integrity-checked: the server recomputes the
// donation's SHA-256 commitment from current data and compares it with the hash recorded at capture.
export default function DonationList({ campaignId, refreshKey }) {
  const [list, setList] = useState(null);
  const [proofs, setProofs] = useState({});

  useEffect(() => {
    let active = true;
    api.get(`/campaigns/${campaignId}/donations`)
      .then((d) => { if (active) setList(d.donations); })
      .catch(() => { if (active) setList([]); });
    return () => { active = false; };
  }, [campaignId, refreshKey]);

  async function check(id) {
    setProofs((p) => ({ ...p, [id]: { loading: true } }));
    try {
      const d = await api.get(`/donations/${id}/proof`);
      // Merkle inclusion: recompute the batch root locally rather than trusting the server's verdict.
      const m = await api.get(`/donations/${id}/merkle-proof`).catch(() => null);
      const merkle = m ? { ...m, browser_valid: await verifyMerkleProofInBrowser(m.leaf_hash, m.proof, m.root) && m.leaf_hash === d.recorded_hash } : null;
      setProofs((p) => ({ ...p, [id]: { ...d, merkle } }));
    } catch (e) {
      setProofs((p) => ({ ...p, [id]: { error: e.message } }));
    }
  }

  if (list === null) return null;

  return (
    <div className="rounded-2xl border border-line bg-surface p-6">
      <h3 className="inline-flex items-center gap-2 font-display font-semibold">
        <HandHeart size={18} className="text-brand" /> Supporters {list.length > 0 && <span className="text-muted">({list.length})</span>}
      </h3>
      {list.length === 0 && <p className="mt-3 text-sm text-muted">No donations yet. Be the first to support this campaign.</p>}
      <ul className="mt-3 divide-y divide-line">
        {list.map((d) => {
          const pr = proofs[d.id];
          return (
            <li key={d.id} className="py-3 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-medium">{d.donor_name || 'Anonymous'}</span>
                <span className="font-display font-semibold">{formatINR(d.amount)}</span>
              </div>
              {d.message && <p className="mt-1 text-ink-700">“{d.message}”</p>}
              <div className="mt-1 flex items-center justify-between text-xs text-muted">
                <span>{formatDate(d.captured_at)}</span>
                {!pr && <button className="underline hover:text-brand" onClick={() => check(d.id)}>Check integrity</button>}
                {pr?.loading && <span>Checking…</span>}
              </div>
              {pr?.error && <p className="mt-1 text-xs text-red-700">{pr.error}</p>}
              {pr?.recorded_hash && (
                <div className={`mt-2 rounded-lg px-3 py-2 text-xs ${pr.matches_record ? 'bg-verify-50 text-verify' : 'bg-red-50 text-red-700'}`}>
                  <p className="inline-flex items-center gap-1.5 font-medium">
                    <ShieldCheck size={13} />
                    {pr.matches_record ? 'Record intact — hash matches the proof taken at capture' : 'Mismatch — this record changed after capture'}
                  </p>
                  <p className="mt-1">Proof: <Hash value={pr.recorded_hash} /></p>
                  <p className="mt-0.5">
                    Blockchain: {pr.verified_on_chain ? `verified live on the ledger (block #${pr.chain.block_number})` : pr.chain.status === 'committed' ? `anchored, block #${pr.chain.block_number}` : 'awaiting anchoring (pending)'}
                  </p>
                  {pr.merkle ? (
                    <p className="mt-0.5">
                      Merkle batch: {pr.merkle.browser_valid ? 'inclusion proof re-checked in your browser ✓' : 'inclusion proof FAILED in your browser ✗'}
                      {' '}({pr.merkle.proof.length} hashes → root <Hash value={pr.merkle.root} chars={8} />
                      {pr.merkle.verified_on_chain ? ', root verified on the ledger' : pr.merkle.batch.chain.status === 'committed' ? ', root anchored on-chain' : ', root anchoring pending'})
                    </p>
                  ) : (
                    <p className="mt-0.5">Merkle batch: not batched yet (batches run every 15 minutes)</p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
