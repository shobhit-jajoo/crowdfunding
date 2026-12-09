// Funding history of one campaign: money raised over time (area) and money released to the campaign
// after milestone approval (line), against the goal. Data: GET /campaigns/:id/analytics (sums only).
import { useEffect, useState } from 'react';
import { ResponsiveContainer, ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, ReferenceLine } from 'recharts';
import { TrendingUp } from 'lucide-react';
import { api } from '../../lib/api.js';
import { SERIES_1, SERIES_2, GRID, MUTED, axisProps, inr, inrTick, dayLabel, ChartTooltip, Legend, TableToggle, DataTable } from './chartKit.jsx';

export default function FundingChart({ campaignId, refreshKey }) {
  const [data, setData] = useState(null);
  const [table, setTable] = useState(false);

  useEffect(() => {
    let live = true;
    api.get(`/campaigns/${campaignId}/analytics`).then((d) => live && setData(d)).catch(() => live && setData(null));
    return () => { live = false; };
  }, [campaignId, refreshKey]);

  if (!data) return null;
  const pts = data.points;
  const last = pts.at(-1) || { raised: 0, released: 0 };
  const hasMoney = pts.some((p) => p.raised > 0);
  const hasReleases = last.released > 0;
  const yMax = Math.max(data.goal, last.raised) * 1.08;

  return (
    <section className="mt-10 rounded-2xl border border-line bg-surface p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="inline-flex items-center gap-2 font-display text-lg font-semibold"><TrendingUp size={18} className="text-brand" /> Funding over time</h2>
          <p className="mt-1 text-sm text-muted">
            {inr(last.raised)} raised of {inr(data.goal)}{hasReleases ? ` · ${inr(last.released)} released after approved milestones` : ''}
          </p>
        </div>
        {hasMoney && <TableToggle shown={table} onToggle={() => setTable((t) => !t)} />}
      </div>

      {!hasMoney ? (
        <p className="mt-6 text-sm text-muted">No donations yet. The chart appears with the first confirmed donation.</p>
      ) : table ? (
        <div className="mt-4">
          <DataTable
            caption="Daily funding history"
            columns={[
              { key: 'date', label: 'Date', format: dayLabel },
              { key: 'donations', label: 'Donations', numeric: true },
              { key: 'raised', label: 'Raised to date', numeric: true, format: inr },
              { key: 'released', label: 'Released to date', numeric: true, format: inr },
            ]}
            rows={[...pts].reverse()}
          />
        </div>
      ) : (
        <>
          {hasReleases && <div className="mt-4"><Legend items={[{ label: 'Raised', color: SERIES_1 }, { label: 'Released', color: SERIES_2, shape: 'line' }]} /></div>}
          <div className="mt-3 h-64" role="img" aria-label={`Funding over time: ${inr(last.raised)} raised of a ${inr(data.goal)} goal`}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={pts} margin={{ top: 16, right: 12, bottom: 0, left: 4 }} accessibilityLayer>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="date" tickFormatter={dayLabel} minTickGap={32} {...axisProps} />
                <YAxis domain={[0, yMax]} tickFormatter={inrTick} width={64} {...axisProps} axisLine={false} />
                <ReferenceLine
                  y={data.goal} stroke={MUTED} strokeWidth={1}
                  label={{ value: `Goal ${inr(data.goal)}`, position: 'insideTopLeft', fill: MUTED, fontSize: 12 }}
                />
                <Tooltip
                  content={<ChartTooltip labelFormatter={dayLabel} />}
                  cursor={{ stroke: MUTED, strokeWidth: 1 }}
                />
                <Area
                  type="monotone" dataKey="raised" name="raised" stroke={SERIES_1} strokeWidth={2} fill={SERIES_1} fillOpacity={0.1}
                  activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2, fill: SERIES_1 }} dot={false} isAnimationActive={false}
                />
                {hasReleases && (
                  <Line
                    type="stepAfter" dataKey="released" name="released" stroke={SERIES_2} strokeWidth={2} dot={false}
                    activeDot={{ r: 5, stroke: '#fff', strokeWidth: 2, fill: SERIES_2 }} isAnimationActive={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-xs text-muted">Daily totals in Indian Standard Time. Refunded donations are not counted.</p>
        </>
      )}
    </section>
  );
}
