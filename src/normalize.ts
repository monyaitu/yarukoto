// 保存されていたデータ・バックアップファイルを読み込むときに、形を確かめて整える。
// アプリを更新してデータの形が変わったときの「引き継ぎ」もここで行う。

import { DEFAULT_SETTINGS, type Placement, type Priority, type Settings, type Task, type TimePref, type WorkOverrides } from './types';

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

  const blockedSlots: Record<string, number[]> = {};
  if (isObject(v.blockedSlots)) {
    for (const [k, list] of Object.entries(v.blockedSlots)) {
      if (/^[0-6]$/.test(k) && Array.isArray(list)) blockedSlots[k] = list.filter(isHour);
    }
  }

  return {
    dayStart,
    dayEnd,
    workCutoff: isHour(v.workCutoff) ? v.workCutoff : DEFAULT_SETTINGS.workCutoff,
    workWeekdays: Array.isArray(v.workWeekdays)
      ? v.workWeekdays.filter((n): n is number => Number.isInteger(n) && n >= 0 && n <= 6)
      : [],
    blockedSlots,
  };
}

/** 形がおかしいタスクは null（読み込まない）。足りない項目は初期値で補う */
export function normalizeTask(v: unknown): Task | null {
  if (!isObject(v)) return null;
  if (typeof v.id !== 'string' || !v.id) return null;
  if (typeof v.name !== 'string' || !v.name.trim()) return null;
  if (!isPositive(v.hours)) return null;
  const dailyHours = isPositive(v.dailyHours) ? v.dailyHours : null;
  // 「毎日」なのに1日の時間がなければ、合計時間のタスクとして扱う
  const mode = v.mode === 'daily' && dailyHours !== null ? 'daily' : 'total';
  return {
    id: v.id,
    name: v.name,
    mode,
    hours: v.hours,
    dailyHours,
    deadline: typeof v.deadline === 'string' && DATE_RE.test(v.deadline) ? v.deadline : null,
    priority: PRIORITIES.includes(v.priority as Priority) ? (v.priority as Priority) : 'medium',
    timePref: TIME_PREFS.includes(v.timePref as TimePref) ? (v.timePref as TimePref) : 'any',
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

export function normalizeOverrides(v: unknown): WorkOverrides {
  const out: WorkOverrides = {};
  if (!isObject(v)) return out;
  for (const [k, val] of Object.entries(v)) {
    if (DATE_RE.test(k) && typeof val === 'boolean') out[k] = val;
  }
  return out;
}
