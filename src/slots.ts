// 時間枠と「その枠が使えるか」のルール（画面とは独立）

import { weekdayOf } from './dateUtils';
import type { Settings, Slot, TimePref, WorkOverrides } from './types';

export const SLOT_LENGTH = 3;

/**
 * 活動時間を 3 時間ごとの枠に分ける。
 * 割り切れないときは最後に短い枠を作る（例: 9〜20 → 9-12 / 12-15 / 15-18 / 18-20）
 */
export function getSlots(settings: Settings): Slot[] {
  const slots: Slot[] = [];
  for (let s = settings.dayStart; s < settings.dayEnd; s += SLOT_LENGTH) {
    slots.push({ start: s, end: Math.min(s + SLOT_LENGTH, settings.dayEnd) });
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

export type BlockReason = 'work' | 'blocked' | null;

/**
 * その枠が使えない理由。使えるなら null。
 * - 'blocked': 曜日ごとに「使わない」と指定した枠
 * - 'work'   : バイトの日で、終了時刻が workCutoff を過ぎる（＝17:00 以降にかかる）枠
 */
export function slotBlockReason(
  date: string,
  slot: Slot,
  settings: Settings,
  overrides: WorkOverrides,
): BlockReason {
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
