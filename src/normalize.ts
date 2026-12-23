// 保存されていたデータ・バックアップファイルを読み込むときに、形を確かめて整える。
// アプリを更新してデータの形が変わったときの「引き継ぎ」もここで行う。

import { DEFAULT_SETTINGS, type Placement, type Priority, type RecurringEvent, type Settings, type Task, type TimePref, type WorkOverrides } from './types';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PRIORITIES: Priority[] = ['high', 'medium', 'low'];
const TIME_PREFS: TimePref[] = ['any', 'morning', 'afternoon', 'evening'];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isHour = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 24;
const isPositive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

export function normalizeSettings(v: unknown): Settings {
  if (!isObject(v)) return DEFAULT_SETTINGS;
  const dayStart = isHour(v.dayStart) && v.dayStart < 24 ? v.dayStart : DEFAULT_SETTINGS.dayStart;
  let dayEnd = isHour(v.dayEnd) ? v.dayEnd : DEFAULT_SETTINGS.dayEnd;
  if (dayEnd <= dayStart) dayEnd = Math.min(24, dayStart + 3);

  // slotLength がない ＝ 3時間枠だったころのデータ → 1時間枠に引き継ぐ
  const isOld = v.slotLength === undefined;
  const slotLength = v.slotLength === 3 ? 3 : 1;

  const blockedSlots: Record<string, number[]> = {};
  if (isObject(v.blockedSlots)) {
    for (const [k, list] of Object.entries(v.blockedSlots)) {
      if (!/^[0-6]$/.test(k) || !Array.isArray(list)) continue;
      const starts = list.filter(isHour);
      // 例: 3時間枠の「13時の枠を使わない」→ 1時間枠の 13・14・15 時を使わない
      blockedSlots[k] = isOld
        ? [...new Set(starts.flatMap((s) => [s, s + 1, s + 2].filter((h) => h < dayEnd)))].sort((a, b) => a - b)
        : starts;
    }
  }

  return {
    slotLength,
    dayStart,
    dayEnd,
    workCutoff: isHour(v.workCutoff) ? v.workCutoff : DEFAULT_SETTINGS.workCutoff,
    workWeekdays: Array.isArray(v.workWeekdays)
      ? v.workWeekdays.filter((n): n is number => Number.isInteger(n) && n >= 0 && n <= 6)
      : [],
    blockedSlots,
    // 昼休みの設定がない古いデータは 12:00〜13:00 にする
    lunchStart: v.lunchStart === null ? null : isHour(v.lunchStart) && v.lunchStart < 24 ? v.lunchStart : 12,
    recurring: Array.isArray(v.recurring)
      ? v.recurring.map(normalizeRecurring).filter((e): e is RecurringEvent => e !== null)
      : [],
  };
}

export function normalizeRecurring(v: unknown): RecurringEvent | null {
  if (!isObject(v)) return null;
  if (typeof v.id !== 'string' || !v.id) return null;
  if (typeof v.name !== 'string' || !v.name.trim()) return null;
  if (!isHour(v.start) || !isHour(v.end) || v.end <= v.start) return null;
  const weekdays = Array.isArray(v.weekdays)
    ? [...new Set(v.weekdays.filter((n): n is number => Number.isInteger(n) && n >= 0 && n <= 6))].sort()
    : [];
  if (weekdays.length === 0) return null;
  if (typeof v.startDate !== 'string' || !DATE_RE.test(v.startDate)) return null;
  const iw = v.intervalWeeks;
  return {
    id: v.id,
    name: v.name,
    weekdays,
    start: v.start,
    end: v.end,
    intervalWeeks: typeof iw === 'number' && Number.isInteger(iw) && iw >= 1 && iw <= 4 ? iw : 1,
    startDate: v.startDate,
    endDate: typeof v.endDate === 'string' && DATE_RE.test(v.endDate) ? v.endDate : null,
  };
}

/** 形がおかしいタスクは null（読み込まない）。足りない項目は初期値で補う */
export function normalizeTask(v: unknown): Task | null {
  if (!isObject(v)) return null;
  if (typeof v.id !== 'string' || !v.id) return null;
  if (typeof v.name !== 'string' || !v.name.trim()) return null;
  // 1日あたりの時間。「合計時間」で登録していた古いタスクは、合計（最大3時間）を1日あたりの時間にする
  let dailyHours: number;
  if (isPositive(v.dailyHours)) dailyHours = v.dailyHours;
  else if (isPositive(v.hours)) dailyHours = Math.min(v.hours, 3);
  else return null;
  return {
    id: v.id,
    name: v.name,
    dailyHours,
    deadline: typeof v.deadline === 'string' && DATE_RE.test(v.deadline) ? v.deadline : null,
    priority: PRIORITIES.includes(v.priority as Priority) ? (v.priority as Priority) : 'medium',
    timePref: TIME_PREFS.includes(v.timePref as TimePref) ? (v.timePref as TimePref) : 'any',
    timeStrict: v.timeStrict === true,
    memo: typeof v.memo === 'string' ? v.memo : '',
    done: v.done === true,
    createdAt: typeof v.createdAt === 'number' ? v.createdAt : 0,
  };
}

export function normalizePlacement(v: unknown): Placement | null {
  if (!isObject(v)) return null;
  if (typeof v.id !== 'string' || typeof v.taskId !== 'string') return null;
  if (typeof v.date !== 'string' || !DATE_RE.test(v.date)) return null;
  if (!isHour(v.slotStart) || !isPositive(v.hours)) return null;
  return { id: v.id, taskId: v.taskId, date: v.date, slotStart: v.slotStart, hours: v.hours, pinned: v.pinned === true };
}

export function normalizeTasks(v: unknown): Task[] {
  return Array.isArray(v) ? v.map(normalizeTask).filter((t): t is Task => t !== null) : [];
}

export function normalizePlacements(v: unknown): Placement[] {
  return Array.isArray(v) ? v.map(normalizePlacement).filter((p): p is Placement => p !== null) : [];
}

/**
 * 1時間を超えるブロック（3時間枠だったころのデータ）を、1時間ずつの続いたブロックに分ける。
 * 例: 13時から3時間 → 13時・14時・15時 の1時間ずつ（固定も引き継ぐ）
 */
export function splitLongPlacements(placements: Placement[]): Placement[] {
  const out: Placement[] = [];
  for (const p of placements) {
    if (p.hours <= 1 + 1e-6) {
      out.push(p);
      continue;
    }
    let left = p.hours;
    for (let i = 0; left > 1e-6; i++) {
      const h = Math.min(1, left);
      out.push({ ...p, id: `${p.id}-${i}`, slotStart: p.slotStart + i, hours: Math.round(h * 100) / 100 });
      left -= h;
    }
  }
  return out;
}

export function normalizeOverrides(v: unknown): WorkOverrides {
  const out: WorkOverrides = {};
  if (!isObject(v)) return out;
  for (const [k, val] of Object.entries(v)) {
    if (DATE_RE.test(k) && typeof val === 'boolean') out[k] = val;
  }
  return out;
}
