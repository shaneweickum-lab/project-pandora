import { useMemo, useRef, useState } from 'react';

export interface Series { name: string; color: string; values: (number | null)[]; dash?: string }
const W = 640, H = 220, PL = 46, PR = 12, PT = 10, PB = 26;

function niceTicks(lo: number, hi: number, n = 4): number[] {
  if (lo === hi) { lo -= 1; hi += 1; }
  const step0 = (hi - lo) / n; const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0)!;
  const start = Math.ceil(lo / step) * step; const out: number[] = [];
  for (let v = start; v <= hi + 1e-9; v += step) out.push(v);
  return out;
}

interface ChartProps {
  title: string; labels: string[]; series: Series[]; yFmt: (v: number) => string; zeroBase?: boolean;
  selected?: number | null; onSelect?: (i: number) => void; kind?: 'line' | 'bar'; note?: string;
}

/** Responsive SVG chart: crosshair + tooltip, legend toggles (legend always shown for >1 series), table view. */
export function Chart({ title, labels, series, yFmt, zeroBase, selected, onSelect, kind = 'line', note }: ChartProps) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const ref = useRef<SVGSVGElement>(null);
  const vis = series.filter(s => !hidden.has(s.name));
  const n = labels.length;
  const { lo, hi, ticks } = useMemo(() => {
    const vals = vis.flatMap(s => s.values.filter((v): v is number => v !== null && Number.isFinite(v)));
    let lo = vals.length ? Math.min(...vals) : 0, hi = vals.length ? Math.max(...vals) : 1;
    if (zeroBase || kind === 'bar') lo = Math.min(0, lo);
    if (hi === lo) hi = lo + 1;
    const pad = (hi - lo) * 0.06; hi += pad; if (!(zeroBase || kind === 'bar')) lo -= pad;
    return { lo, hi, ticks: niceTicks(lo, hi) };
  }, [vis, zeroBase, kind]);
  const x = (i: number) => PL + (n <= 1 ? 0.5 : kind === 'bar' ? (i + 0.5) / n : i / (n - 1)) * (W - PL - PR);
  const y = (v: number) => PT + (1 - (v - lo) / (hi - lo)) * (H - PT - PB);
  const xTicks = useMemo(() => { const k = Math.min(6, n); return Array.from({ length: k }, (_, i) => Math.round((i * (n - 1)) / Math.max(1, k - 1))); }, [n]);

  const idxFrom = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect(); const px = ((clientX - r.left) / r.width) * W;
    const t = kind === 'bar' ? (px - PL) / (W - PL - PR) * n - 0.5 : (px - PL) / (W - PL - PR) * (n - 1);
    return Math.max(0, Math.min(n - 1, Math.round(t)));
  };
  const barW = Math.max(1.5, ((W - PL - PR) / Math.max(1, n)) * 0.7 / Math.max(1, vis.length));
  const hi_i = hover ?? selected ?? null;
  return (
    <figure className="chart" aria-label={title}>
      <figcaption>
        <span className="chart-title">{title}</span>
        <button className="link" onClick={() => setTable(t => !t)} aria-pressed={table}>{table ? 'chart' : 'table'}</button>
      </figcaption>
      {series.length > 1 && (
        <div className="legend" role="group" aria-label="Series">
          {series.map(s => (
            <button key={s.name} className={`legend-item ${hidden.has(s.name) ? 'off' : ''}`} aria-pressed={!hidden.has(s.name)}
              onClick={() => setHidden(h => { const c = new Set(h); c.has(s.name) ? c.delete(s.name) : c.add(s.name); return c; })}>
              <i style={{ background: s.color, borderTop: s.dash ? `2px dashed ${s.color}` : undefined }} />{s.name}
            </button>
          ))}
        </div>
      )}
      {table ? (
        <div className="tablewrap"><table className="mini"><thead><tr><th>Period</th>{vis.map(s => <th key={s.name}>{s.name}</th>)}</tr></thead>
          <tbody>{labels.map((l, i) => <tr key={l + i} className={i === selected ? 'sel' : ''} onClick={() => onSelect?.(i)}><td>{l}</td>{vis.map(s => <td key={s.name}>{s.values[i] == null ? '-' : yFmt(s.values[i] as number)}</td>)}</tr>)}</tbody></table></div>
      ) : (
        <div className="chart-box">
          <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${vis.map(s => s.name).join(', ')}`}
            onPointerMove={e => setHover(idxFrom(e.clientX))} onPointerLeave={() => setHover(null)}
            onClick={e => onSelect?.(idxFrom(e.clientX))}>
            {ticks.map(t => (<g key={t}><line x1={PL} x2={W - PR} y1={y(t)} y2={y(t)} className="grid" /><text x={PL - 6} y={y(t) + 3} textAnchor="end" className="axis">{yFmt(t)}</text></g>))}
            {xTicks.map(i => <text key={i} x={x(i)} y={H - 8} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'} className="axis">{labels[i]}</text>)}
            {selected != null && <rect x={x(selected) - (kind === 'bar' ? ((W - PL - PR) / n) / 2 : 3)} y={PT} width={kind === 'bar' ? (W - PL - PR) / n : 6} height={H - PT - PB} className="selband" />}
            {kind === 'line' && vis.map(s => {
              let d = ''; let pen = false;
              s.values.forEach((v, i) => { if (v == null || !Number.isFinite(v)) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; pen = true; });
              return <path key={s.name} d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dash} />;
            })}
            {kind === 'bar' && vis.map((s, si) => s.values.map((v, i) => v == null ? null : (
              <rect key={s.name + i} x={x(i) - (barW * vis.length) / 2 + si * barW} width={Math.max(1, barW - 1)} y={Math.min(y(v), y(0))} height={Math.abs(y(v) - y(0))} fill={s.color} rx={1.5} />
            )))}
            {hi_i != null && <line x1={x(hi_i)} x2={x(hi_i)} y1={PT} y2={H - PB} className="cross" />}
            {kind === 'line' && hi_i != null && vis.map(s => s.values[hi_i] != null && <circle key={s.name} cx={x(hi_i)} cy={y(s.values[hi_i] as number)} r={4} fill={s.color} className="dot" />)}
          </svg>
          {hover != null && (
            <div className="tip" style={{ left: `${(x(hover) / W) * 100}%` }}>
              <b>{labels[hover]}</b>
              {vis.map(s => <div key={s.name}><i style={{ background: s.color }} />{s.name}: {s.values[hover] == null ? '-' : yFmt(s.values[hover] as number)}</div>)}
            </div>
          )}
        </div>
      )}
      {note && <div className="note">{note}</div>}
    </figure>
  );
}

export function Spark({ values, color = 'var(--series-1)' }: { values: number[]; color?: string }) {
  if (values.length < 2) return null;
  const lo = Math.min(...values), hi = Math.max(...values), r = hi - lo || 1;
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${(i / (values.length - 1)) * 100},${20 - ((v - lo) / r) * 18 - 1}`).join('');
  return <svg viewBox="0 0 100 20" className="spark" preserveAspectRatio="none" aria-hidden><path d={d} fill="none" stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" /></svg>;
}
