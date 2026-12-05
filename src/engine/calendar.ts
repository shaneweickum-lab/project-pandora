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
