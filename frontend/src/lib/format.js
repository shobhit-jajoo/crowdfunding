// Display formatters. Amounts from the API are already in whole rupees.
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

export const formatINR = (rupees) => inr.format(rupees ?? 0);

export const formatDate = (d) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export const progressPct = (raised, goal) =>
  goal > 0 ? Math.min(100, Math.round((raised / goal) * 100)) : 0;

export const CATEGORY_LABELS = {
  medical: 'Medical', education: 'Education', social: 'Social cause',
  startup: 'Startup', environment: 'Environment', community: 'Community',
};

export const STATUS_LABELS = {
  draft: 'Draft', pending_approval: 'Pending review', approved: 'Approved',
  active: 'Active', rejected: 'Rejected', completed: 'Completed', cancelled: 'Cancelled',
};
