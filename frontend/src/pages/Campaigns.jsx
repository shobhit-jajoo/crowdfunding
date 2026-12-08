import { useEffect, useState } from 'react';
import { Search, Megaphone } from 'lucide-react';
import { api } from '../lib/api.js';
import { Container, Button } from '../components/ui/primitives.jsx';
import { PageHeader, EmptyState } from './_shared.jsx';
import CampaignCard from '../components/CampaignCard.jsx';
import { CATEGORY_LABELS } from '../lib/format.js';

export default function Campaigns() {
  const [all, setAll] = useState(null);
  const [error, setError] = useState('');
  const [cat, setCat] = useState('');
  const [q, setQ] = useState('');

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (cat) params.set('category', cat);
    if (q) params.set('q', q);
    setAll(null);
    api.get(`/campaigns?${params.toString()}`)
      .then((d) => active && setAll(d.campaigns))
      .catch((e) => active && setError(e.message));
    return () => { active = false; };
  }, [cat, q]);

  return (
    <>
      <PageHeader title="Campaigns" lead="Browse active fundraisers. Open any campaign to verify its on-chain record." />
      <Container className="py-10">
        <div className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search campaigns"
              className="h-11 w-full rounded-lg border border-line bg-surface pl-10 pr-3 outline-none focus:border-brand"
            />
          </div>
          <select
            value={cat}
            onChange={(e) => setCat(e.target.value)}
            className="h-11 rounded-lg border border-line bg-surface px-3 outline-none focus:border-brand"
          >
            <option value="">All categories</option>
            {Object.entries(CATEGORY_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>

        {error && <p className="rounded-lg bg-red-50 px-4 py-3 text-red-700">{error}</p>}
        {!error && all === null && <p className="py-16 text-center text-muted">Loading campaigns…</p>}
        {!error && all && all.length === 0 && (
          <EmptyState icon={Megaphone} title="No campaigns to show" action={<Button to="/register">Start a campaign</Button>}>
            {q || cat ? 'Nothing matches your filters yet.' : 'Approved campaigns will appear here as creators publish them.'}
          </EmptyState>
        )}
        {all && all.length > 0 && (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {all.map((c) => <CampaignCard key={c.id} campaign={c} />)}
          </div>
        )}
      </Container>
    </>
  );
}
