export const usd = (n: number) => {
  const a = Math.abs(n), s = n < 0 ? '-' : '';
  return a >= 1e9 ? `${s}$${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${s}$${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${s}$${(a / 1e3).toFixed(0)}K` : `${s}$${Math.round(a)}`;
};
export const f1 = (n: number) => (Number.isFinite(n) ? n.toFixed(1) : '-');
export const signed = (n: number, d = 1) => `${n >= 0 ? '+' : ''}${n.toFixed(d)}`;
export function fmtMetric(unit: 'usd' | 'pct' | 'score' | 'count', v: number): string {
  if (unit === 'usd') return usd(v);
  if (unit === 'pct') return `${v.toFixed(1)}%`;
  if (unit === 'count') return Number.isInteger(v) ? String(v) : v.toFixed(1);
  return v.toFixed(1);
}
export const bytes = (n?: number) => (n === undefined ? 'unknown' : n > 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e3).toFixed(0)} KB`);
