// Platform overview for administrators and auditors: headline figures, daily donations and the split
// by campaign category over a chosen period. Data: GET /admin/analytics?days=N (sums and counts only).
import { useEffect, useState } from 'react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, LabelList } from 'recharts';
import { BarChart3, Loader2 } from 'lucide-react';
import { api } from '../../lib/api.js';
import { CATEGORY_LABELS, STATUS_LABELS } from '../../lib/format.js';
import { SERIES_1, GRID, TEXT, axisProps, inr, inrTick, dayLabel, ChartTooltip, TableToggle, DataTable } from './chartKit.jsx';

const RANGES = [7, 30, 90, 365];

export default function PlatformCharts() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [table, setTable] = useState(false);

  useEffect(() => {
    let live = true;
    setError('');
    api.get(`/admin/analytics?days=${days}`)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [days]);

  const t = data?.totals;
  const cats = (data?.by_category || []).map((c) => ({ ...c, label: CATEGORY_LABELS[c.category] || c.category }));

  return (
    <section className="rounded-2xl border border-line bg-surface p-6 lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="inline-flex items-center gap-2 font-display text-lg font-semibold"><BarChart3 size={18} className="text-brand" /> Platform activity</h2>
        <div className="flex items-center gap-4">
          {data && <TableToggle shown={table} onToggle={() => setTable((v) => !v)} />}
          <div className="inline-flex rounded-lg border border-line p-0.5" role="group" aria-label="Period">
            {RANGES.map((r) => (
              <button
                key={r} type="button" onClick={() => setDays(r)} aria-pressed={days === r}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${days === r ? 'bg-brand text-white' : 'text-ink-700 hover:bg-brand-50'}`}
              >
                {r === 365 ? '1 year' : `${r} days`}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && <p className="mt-4 text-sm text-red-700">{error}</p>}
      {!data && !error && <p className="mt-6 inline-flex items-center gap-2 text-sm text-muted"><Loader2 size={15} className="animate-spin" /> Loading…</p>}

      {data && (
        <>
          <dl className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <Stat label="Raised" value={inr(t.raised)} />
            <Stat label="Donations" value={t.donations.toLocaleString('en-IN')} />
            <Stat label="Signed-in donors" value={t.donors.toLocaleString('en-IN')} />
            <Stat label="Released to campaigns" value={inr(t.released)} />
            <Stat label="Refunded" value={inr(t.refunded)} note={t.refunds ? `${t.refunds} refund${t.refunds === 1 ? '' : 's'}` : null} />
          </dl>

          {table ? (
            <div className="mt-6 grid gap-6 lg:grid-cols-2">
              <DataTable caption="Donations per day" rows={[...data.daily].reverse()} columns={[
                { key: 'date', label: 'Date', format: dayLabel },
                { key: 'donations', label: 'Donations', numeric: true },
                { key: 'amount', label: 'Amount', numeric: true, format: inr },
              ]} />
              <DataTable caption="Raised by category" rows={cats} columns={[
                { key: 'label', label: 'Category' },
                { key: 'donations', label: 'Donations', numeric: true },
                { key: 'amount', label: 'Amount', numeric: true, format: inr },
              ]} />
            </div>
          ) : (
            <div className="mt-6 grid gap-8 lg:grid-cols-5">
              <div className="lg:col-span-3">
                <h3 className="text-sm font-medium text-ink-700">Donations per day</h3>
                <div className="mt-2 h-60" role="img" aria-label={`Donations per day over the last ${data.days} days, ${inr(t.raised)} in total`}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.daily} margin={{ top: 8, right: 8, bottom: 0, left: 4 }} barCategoryGap={2} accessibilityLayer>
                      <CartesianGrid stroke={GRID} vertical={false} />
                      <XAxis dataKey="date" tickFormatter={dayLabel} minTickGap={28} {...axisProps} />
                      <YAxis tickFormatter={inrTick} width={64} {...axisProps} axisLine={false} allowDecimals={false} />
                      <Tooltip
                        cursor={{ fill: GRID, fillOpacity: 0.5 }}
                        content={<ChartTooltip labelFormatter={dayLabel} valueFormatter={(v, p) => `${inr(v)} · ${p.payload.donations} donation${p.payload.donations === 1 ? '' : 's'}`} />}
                      />
                      <Bar dataKey="amount" name="" fill={SERIES_1} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
              <div className="lg:col-span-2">
                <h3 className="text-sm font-medium text-ink-700">Raised by category</h3>
                {cats.length === 0 ? (
                  <p className="mt-4 text-sm text-muted">No donations in this period.</p>
                ) : (
                  <div className="mt-2" style={{ height: Math.max(120, cats.length * 40 + 16) }} role="img" aria-label="Amount raised by campaign category">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={cats} layout="vertical" margin={{ top: 4, right: 72, bottom: 4, left: 0 }} barCategoryGap={8} accessibilityLayer>
                        <XAxis type="number" hide domain={[0, 'dataMax']} />
                        <YAxis type="category" dataKey="label" width={96} {...axisProps} axisLine={false} tick={{ fill: TEXT, fontSize: 12 }} />
                        <Tooltip cursor={{ fill: GRID, fillOpacity: 0.5 }} content={<ChartTooltip valueFormatter={(v, p) => `${inr(v)} · ${p.payload.donations} donation${p.payload.donations === 1 ? '' : 's'}`} />} />
                        <Bar dataKey="amount" name="" fill={SERIES_1} radius={[0, 4, 4, 0]} maxBarSize={24} isAnimationActive={false}>
                          <LabelList dataKey="amount" position="right" formatter={inrTick} fill={TEXT} fontSize={12} />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="mt-6 border-t border-line pt-4">
            <h3 className="text-sm font-medium text-ink-700">Campaigns by status <span className="font-normal text-muted">(all time)</span></h3>
            <ul className="mt-2 flex flex-wrap gap-2 text-sm">
              {data.campaigns_by_status.length === 0 && <li className="text-muted">No campaigns yet.</li>}
              {data.campaigns_by_status.map((s) => (
                <li key={s.status} className="rounded-full border border-line px-3 py-1">
                  <span className="font-semibold tabular-nums">{s.count}</span> <span className="text-muted">{STATUS_LABELS[s.status] || s.status}</span>
                </li>
              ))}
            </ul>
          </div>
          <p className="mt-3 text-xs text-muted">Last {data.days} days, Indian Standard Time. Refunded donations are not counted as raised.</p>
        </>
      )}
    </section>
  );
}

function Stat({ label, value, note }) {
  return (
    <div className="rounded-xl border border-line bg-paper px-4 py-3">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-1 font-display text-xl font-semibold tabular-nums text-ink">{value}</dd>
      {note && <dd className="text-xs text-muted">{note}</dd>}
    </div>
  );
}
