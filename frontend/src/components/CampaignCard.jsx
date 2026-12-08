import { Link } from 'react-router-dom';
import { formatINR, progressPct, CATEGORY_LABELS, STATUS_LABELS } from '../lib/format.js';

const statusStyles = {
  active: 'bg-verify-50 text-verify',
  approved: 'bg-verify-50 text-verify',
  pending_approval: 'bg-amber-50 text-signal',
  draft: 'bg-slate-100 text-muted',
  rejected: 'bg-red-50 text-red-700',
  completed: 'bg-brand-50 text-brand',
  cancelled: 'bg-slate-100 text-muted',
};

export function StatusBadge({ status }) {
  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${statusStyles[status] || 'bg-slate-100 text-muted'}`}>
      {STATUS_LABELS[status] || status}
    </span>
  );
}

export default function CampaignCard({ campaign, showStatus = false }) {
  const pct = progressPct(campaign.raised_amount, campaign.goal_amount);
  return (
    <Link
      to={`/campaigns/${campaign.id}`}
      className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-surface transition-colors hover:border-brand/50"
    >
      {campaign.cover_image_url && (
        <img src={campaign.cover_image_url} alt="" loading="lazy" className="aspect-video w-full object-cover" />
      )}
      <div className="flex flex-1 flex-col p-5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-brand">{CATEGORY_LABELS[campaign.category]}</span>
        {showStatus && <StatusBadge status={campaign.status} />}
      </div>
      <h3 className="mt-2 font-display text-lg font-semibold leading-snug group-hover:text-brand">{campaign.title}</h3>
      <p className="mt-1.5 line-clamp-2 flex-1 text-sm text-muted">{campaign.summary}</p>

      <div className="mt-4">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-line">
          <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
        </div>
        <div className="mt-2 flex items-center justify-between text-sm">
          <span className="font-medium text-ink">{formatINR(campaign.raised_amount)}</span>
          <span className="text-muted">of {formatINR(campaign.goal_amount)}</span>
        </div>
      </div>
      </div>
    </Link>
  );
}
