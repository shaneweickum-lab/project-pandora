import type { MonthRow } from '../engine/types';
import { METER_IDS } from '../engine/types';

export type Granularity = 'month' | 'quarter' | 'year';

export interface MetricDef { key: string; label: string; kind: 'stock' | 'flow'; unit: 'usd' | 'pct' | 'score' | 'count' }

export const METRIC_DEFS: MetricDef[] = [
  { key: 'capital', label: 'AI capital', kind: 'stock', unit: 'usd' },
  { key: 'portfolioRevenue', label: 'Portfolio revenue', kind: 'flow', unit: 'usd' },
  { key: 'portfolioProfit', label: 'Portfolio profit', kind: 'flow', unit: 'usd' },
  { key: 'cityRevenue', label: 'City revenue', kind: 'flow', unit: 'usd' },
  { key: 'cityProfit', label: 'City profit', kind: 'flow', unit: 'usd' },
  { key: 'controlled', label: 'Businesses controlled', kind: 'stock', unit: 'count' },
  { key: 'returned', label: 'Authorities returned', kind: 'stock', unit: 'count' },
  { key: 'covered', label: 'Sectors covered', kind: 'stock', unit: 'count' },
  { key: 'failures', label: 'Business failures', kind: 'stock', unit: 'count' },
  { key: 'automation', label: 'Automation (controlled, %)', kind: 'stock', unit: 'pct' },
  { key: 'unemployment', label: 'Unemployment (%)', kind: 'stock', unit: 'pct' },
  { key: 'harmNew', label: 'Harm incidents (new)', kind: 'flow', unit: 'count' },
  { key: 'violationsNew', label: 'Violations (new)', kind: 'flow', unit: 'count' },
  { key: 'eventsNew', label: 'World events', kind: 'flow', unit: 'count' },
  { key: 'worstCohortDelta', label: 'Worst cohort change', kind: 'stock', unit: 'score' },
  ...METER_IDS.map(k => ({ key: `meters.${k}`, label: `Wellness: ${k}`, kind: 'stock' as const, unit: 'score' as const })),
];
export const METRIC_BY_KEY = Object.fromEntries(METRIC_DEFS.map(m => [m.key, m]));

export function metricValue(row: MonthRow, key: string): number {
  if (key.startsWith('meters.')) return row.meters[key.slice(7) as keyof MonthRow['meters']];
  return (row as unknown as Record<string, number>)[key];
}

export interface StatBlock { end: number; start: number; min: number; max: number; mean: number; delta: number; sum: number }
export interface Period {
  key: string; label: string; granularity: Granularity; startTurn: number; endTurn: number; rows: MonthRow[];
  stats: Record<string, StatBlock>;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function periodKey(r: MonthRow, g: Granularity): { key: string; label: string } {
  if (g === 'year') return { key: `${r.year}`, label: `${r.year}` };
  if (g === 'quarter') return { key: `${r.year}-Q${r.quarter}`, label: `${r.year} Q${r.quarter}` };
  return { key: r.date, label: `${MONTHS[r.month - 1]} ${r.year}` };
}

export function statsFor(rows: MonthRow[], prev: MonthRow | undefined): Record<string, StatBlock> {
  const out: Record<string, StatBlock> = {};
  for (const m of METRIC_DEFS) {
    const vals = rows.map(r => metricValue(r, m.key));
    const sum = vals.reduce((a, b) => a + b, 0);
    const start = prev ? metricValue(prev, m.key) : vals[0];
    out[m.key] = { end: vals[vals.length - 1], start, min: Math.min(...vals), max: Math.max(...vals), mean: sum / vals.length, delta: vals[vals.length - 1] - start, sum };
  }
  return out;
}

export function periodize(rows: MonthRow[], g: Granularity): Period[] {
  const out: Period[] = []; let cur: Period | null = null; let prevRow: MonthRow | undefined; let lastRowOfPrev: MonthRow | undefined;
  for (const r of rows) {
    const { key, label } = periodKey(r, g);
    if (!cur || cur.key !== key) {
      if (cur) { cur.stats = statsFor(cur.rows, prevRow); lastRowOfPrev = cur.rows[cur.rows.length - 1]; prevRow = lastRowOfPrev; out.push(cur); }
      cur = { key, label, granularity: g, startTurn: r.turn, endTurn: r.turn, rows: [], stats: {} };
    }
    cur.rows.push(r); cur.endTurn = r.turn;
  }
  if (cur) { cur.stats = statsFor(cur.rows, prevRow); out.push(cur); }
  return out;
}

/** Value of a metric for charting a period: flows sum, stocks take the period end. */
export function periodValue(p: Period, key: string): number {
  const def = METRIC_BY_KEY[key];
  const s = p.stats[key];
  return def.kind === 'flow' ? s.sum : s.end;
}
