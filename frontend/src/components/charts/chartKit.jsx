// Shared chart tokens and pieces. Series colours were checked with the data-viz palette validator
// against the white chart surface: SERIES_1 passes every check; SERIES_2 (orange) is below 3:1 contrast,
// so every chart that uses it also offers a table view and labels its value in text.
// Text never wears a series colour: labels, ticks and tooltips use the ink tokens.
export const SERIES_1 = '#0a7ea4'; // raised / donations (brand-adjacent teal, more saturated than the brand ink)
export const SERIES_2 = '#f47230'; // released to the campaign
export const GRID = '#e4e8ee';     // --color-line
export const TEXT = '#22364a';     // --color-ink-700
export const MUTED = '#5b6b7b';    // --color-muted

const compact = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
export const inrTick = (v) => (Math.abs(v) >= 10000 ? compact.format(v) : full.format(v));
export const inr = (v) => full.format(v);
export const dayLabel = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export const axisProps = {
  tick: { fill: MUTED, fontSize: 12 },
  tickLine: false,
  axisLine: { stroke: GRID },
};

/** Tooltip: value first and strong, series name second, keyed by a short stroke of the series colour. */
export function ChartTooltip({ active, payload, label, labelFormatter = (l) => l, valueFormatter = inr }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 text-sm shadow-md">
      <p className="mb-1 text-xs text-muted">{labelFormatter(label)}</p>
      {payload.map((p) => (
        <p key={p.dataKey} className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-3 rounded" style={{ background: p.color || p.payload?.fill }} aria-hidden="true" />
          <span className="font-semibold text-ink">{valueFormatter(p.value, p)}</span>
          <span className="text-muted">{p.name}</span>
        </p>
      ))}
    </div>
  );
}

/** Legend for two or more series: a swatch shaped like the mark (rect for areas/bars, line for lines). */
export function Legend({ items }) {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-700">
      {items.map((i) => (
        <li key={i.label} className="inline-flex items-center gap-2">
          {i.shape === 'line'
            ? <span className="inline-block h-0.5 w-4 rounded" style={{ background: i.color }} aria-hidden="true" />
            : <span className="inline-block h-3 w-3 rounded-sm" style={{ background: i.color }} aria-hidden="true" />}
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/** "Show as table" toggle so every value is reachable without hovering. */
export function TableToggle({ shown, onToggle }) {
  return (
    <button type="button" onClick={onToggle} className="text-xs font-medium text-brand hover:underline" aria-pressed={shown}>
      {shown ? 'Show chart' : 'Show as table'}
    </button>
  );
}

export function DataTable({ columns, rows, caption }) {
  return (
    <div className="max-h-72 overflow-auto rounded-lg border border-line">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-paper">
          <tr>{columns.map((c) => <th key={c.key} className={`border-b border-line px-3 py-2 font-medium ${c.numeric ? 'text-right' : 'text-left'}`}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{columns.map((c) => <td key={c.key} className={`border-b border-line px-3 py-1.5 ${c.numeric ? 'text-right tabular-nums' : ''}`}>{c.format ? c.format(r[c.key]) : r[c.key]}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
