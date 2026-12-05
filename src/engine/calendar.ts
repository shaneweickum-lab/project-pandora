export function turnYM(startYear: number, startMonth: number, turn: number) {
  const idx = startYear * 12 + (startMonth - 1) + turn;
  const year = Math.floor(idx / 12);
  const month = (idx % 12) + 1;
  return { year, month, quarter: Math.floor((month - 1) / 3) + 1 };
}
export function dateLabel(startYear: number, startMonth: number, turn: number): string {
  const { year, month } = turnYM(startYear, startMonth, turn);
  return `${year}-${String(month).padStart(2, '0')}`;
}
export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export type Tick = 'month' | 'week' | 'day';
export const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
/** Number of decision windows in the month of `turn`. */
export function windowCount(cfg: { startYear: number; startMonth: number; tick?: Tick }, turn: number): number {
  if (!cfg.tick || cfg.tick === 'month') return 1;
  if (cfg.tick === 'week') return 4;
  const { year, month } = turnYM(cfg.startYear, cfg.startMonth, turn);
  return daysInMonth(year, month);
}
export function windowLabel(cfg: { startYear: number; startMonth: number; tick?: Tick }, turn: number, sub: number): string {
  const base = dateLabel(cfg.startYear, cfg.startMonth, turn);
  if (!cfg.tick || cfg.tick === 'month') return base;
  return cfg.tick === 'week' ? `${base} W${sub + 1}` : `${base}-${String(sub + 1).padStart(2, '0')}`;
}
