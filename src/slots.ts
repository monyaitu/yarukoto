// 時間枠と「その枠が使えるか」のルール（画面とは独立）

import { weekdayOf } from './dateUtils';
import type { Settings, Slot, TimePref, WorkOverrides } from './types';

/**
 * 活動時間を枠に分ける（通常は1時間ごと: 10〜19 → 10-11 / 11-12 / … / 18-19）。
 * 割り切れないときは最後に短い枠を作る（3時間枠の例: 9〜20 → 9-12 / 12-15 / 15-18 / 18-20）
 */
export function getSlots(settings: Settings): Slot[] {
  const len = settings.slotLength > 0 ? settings.slotLength : 1;
  const slots: Slot[] = [];
  for (let s = settings.dayStart; s < settings.dayEnd; s += len) {
    slots.push({ start: s, end: Math.min(s + len, settings.dayEnd) });
  }
  return slots;
}

export function findSlot(settings: Settings, start: number): Slot | undefined {
  return getSlots(settings).find((s) => s.start === start);
}

export function slotLength(slot: Slot): number {
  return slot.end - slot.start;
}

/** バイトの日か（日付ごとの設定 → 曜日の設定 の順に見る） */
export function isWorkDay(date: string, settings: Settings, overrides: WorkOverrides): boolean {
  if (Object.prototype.hasOwnProperty.call(overrides, date)) return overrides[date];
  return settings.workWeekdays.includes(weekdayOf(date));
}

export type BlockReason = 'lunch' | 'work' | 'blocked' | null;

/**
 * その枠が使えない理由。使えるなら null。
 * - 'lunch'  : 毎日の昼休み（lunchStart から1時間）にかかる枠
 * - 'blocked': 曜日ごとに「使わない」と指定した枠
 * - 'work'   : バイトの日で、終了時刻が workCutoff を過ぎる（＝17:00 以降にかかる）枠
 */
export function slotBlockReason(
  date: string,
  slot: Slot,
  settings: Settings,
  overrides: WorkOverrides,
): BlockReason {
  const lunch = settings.lunchStart;
  if (lunch !== null && slot.start < lunch + 1 && slot.end > lunch) return 'lunch';
  const blocked = settings.blockedSlots[String(weekdayOf(date))] ?? [];
  if (blocked.includes(slot.start)) return 'blocked';
  if (isWorkDay(date, settings, overrides) && slot.end > settings.workCutoff) return 'work';
  return null;
}

export function isSlotUsable(
  date: string,
  slot: Slot,
  settings: Settings,
  overrides: WorkOverrides,
): boolean {
  return slotBlockReason(date, slot, settings, overrides) === null;
}

/** すでに始まった（または過ぎた）枠か。hour は 14.5 = 14:30 のような小数 */
export function isPast(date: string, slot: Slot, clock: { today: string; hour: number }): boolean {
  if (date < clock.today) return true;
  return date === clock.today && slot.start < clock.hour;
}

/** 枠の時間帯：12時より前に始まる=午前、12〜16時=午後、16時以降=夕方 */
export function slotPeriod(slot: Slot): Exclude<TimePref, 'any'> {
  if (slot.start < 12) return 'morning';
  if (slot.start < 16) return 'afternoon';
  return 'evening';
}
