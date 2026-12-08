import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { api } from '../lib/api.js';
import { DocList } from './DocumentManager.jsx';

// Public evidence section on the campaign page: descriptions + fingerprints (files stay encrypted).
export default function CampaignDocuments({ campaignId }) {
  const [docs, setDocs] = useState([]);
  useEffect(() => {
    let alive = true;
    api.get(`/campaigns/${campaignId}/documents`).then((d) => alive && setDocs(d.documents)).catch(() => {});
    return () => { alive = false; };
  }, [campaignId]);
  if (docs.length === 0) return null;
  return (
    <section className="mt-10">
      <h2 className="inline-flex items-center gap-2 font-display text-lg font-semibold"><ShieldCheck size={18} className="text-brand" /> Supporting evidence</h2>
      <p className="mb-3 mt-1 text-sm text-muted">
        Reviewed by the platform. Files are kept encrypted; each one's fingerprint is recorded on the blockchain.
        Have a copy? <Link to="/verify" className="text-brand hover:underline">Check it's genuine</Link>.
      </p>
      <DocList docs={docs} campaignId={campaignId} />
    </section>
  );
}
