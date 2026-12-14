// 日付を "YYYY-MM-DD" の文字列で扱うための小さな道具

export const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'];

const pad = (n: number) => String(n).padStart(2, '0');

export function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(s: string, n: number): string {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}

export function weekdayOf(s: string): number {
  return parseDate(s).getDay();
}

export function dateRange(start: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDays(start, i));
}

/** "12/14" */
export function formatMD(s: string): string {
  const d = parseDate(s);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

/** "12/14(月)" */
export function formatMDW(s: string): string {
  return `${formatMD(s)}(${WEEKDAY_LABELS[weekdayOf(s)]})`;
}

/** 10 → "10:00" */
export function formatHour(h: number): string {
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  return `${hh}:${pad(mm)}`;
}

/** 1.5 → "1.5" / 2 → "2" */
export function formatHours(h: number): string {
  return String(Math.round(h * 100) / 100);
}
