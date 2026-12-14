// 自動スケジュールの計算（画面とは独立。src/scheduler.test.ts でテストしている）
//
// ルール
//  1. 締め切りが近い → 優先度が高い の順に配置
//  2. 締め切りのあるタスクは締め切り日までに配置
//  3. 希望の時間帯があればなるべくその枠へ
//  4. 長いタスクはなるべく別々の日に分散
//  5. 1日に最低1枠は空きを残す（締め切りに間に合わないときだけ、空き枠も使う）
//  6. バイトの日に使えない枠・使わない枠には絶対に置かない
//  7. 入らなかったタスクは unscheduled として返す（画面で警告）

import { addDays, dateRange } from './dateUtils';
import { findSlot, getSlots, isPast, isSlotUsable, slotBlockReason, slotLength, slotPeriod } from './slots';
import type { Placement, Settings, Slot, Task, WorkOverrides } from './types';

export const SCHEDULE_DAYS = 14;
const EPS = 1e-6;

export interface Clock {
  /** 今日 YYYY-MM-DD */
  today: string;
  /** 今の時刻（14.5 = 14:30） */
  hour: number;
}

export interface ScheduleContext {
  settings: Settings;
  overrides: WorkOverrides;
  clock: Clock;
  /** 何日分を対象にするか（省略時 14） */
  days?: number;
}

export type UnscheduledReason = 'deadline' | 'overdue' | 'capacity';

export interface Unscheduled {
  taskId: string;
  taskName: string;
  missingHours: number;
  reason: UnscheduledReason;
}

export interface ReserveUse {
  taskId: string;
  taskName: string;
  date: string;
}

export interface ScheduleResult {
  placements: Placement[];
  unscheduled: Unscheduled[];
  /** 締め切りに間に合わせるため「1日1枠の空き」を使ってしまった日 */
  reserveUsed: ReserveUse[];
}

export interface Move {
  taskId: string;
  taskName: string;
  from: { date: string; slotStart: number };
  to: { date: string; slotStart: number }[];
}

export interface RelocateResult {
  placements: Placement[];
  moved: Move[];
  failed: Unscheduled[];
}

export const slotKey = (date: string, start: number) => `${date}@${start}`;

let idCounter = 0;
export function newId(): string {
  idCounter += 1;
  return `${Date.now().toString(36)}-${idCounter.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 } as const;

/** ルール1: 締め切りが近い順 → 優先度が高い順 → 先に登録した順 */
export function compareTasks(a: Task, b: Task): number {
  const da = a.deadline ?? '9999-12-31';
  const db = b.deadline ?? '9999-12-31';
  if (da !== db) return da < db ? -1 : 1;
  const pr = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (pr !== 0) return pr;
  return a.createdAt - b.createdAt;
}

function windowDays(ctx: ScheduleContext): string[] {
  return dateRange(ctx.clock.today, ctx.days ?? SCHEDULE_DAYS);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** 過去（すでに始まった枠）のブロック。作り直しても動かさず、済んだ分として数える */
export function isFrozen(p: Placement, ctx: ScheduleContext): boolean {
  const slot = findSlot(ctx.settings, p.slotStart) ?? { start: p.slotStart, end: p.slotStart + p.hours };
  return isPast(p.date, slot, ctx.clock);
}

/** その枠に新しくタスクを置いてよいか（使える枠で、まだ始まっていない） */
export function isPlaceable(date: string, slot: Slot, ctx: ScheduleContext): boolean {
  return isSlotUsable(date, slot, ctx.settings, ctx.overrides) && !isPast(date, slot, ctx.clock);
}

/** 今の設定では置けない場所にあるブロック（バイトの日を追加した・設定を変えた等） */
export function findInvalidPlacements(placements: Placement[], ctx: ScheduleContext): Placement[] {
  return placements.filter((p) => {
    if (isFrozen(p, ctx)) return false;
    const slot = findSlot(ctx.settings, p.slotStart);
    if (!slot) return true;
    if (!isSlotUsable(p.date, slot, ctx.settings, ctx.overrides)) return true;
    return p.hours > slotLength(slot) + EPS;
  });
}

interface PlaceResult {
  placed: Placement[];
  remaining: number;
  reserveDates: string[];
}

/**
 * 1つのタスクの hours 時間分を空いている枠に置く。
 * occupied は書き換える（置いた枠を追加する）。
 */
function placeHours(
  task: Task,
  hours: number,
  occupied: Set<string>,
  existingForTask: Placement[],
  ctx: ScheduleContext,
): PlaceResult {
  const slots = getSlots(ctx.settings);
  // ルール2: 締め切り日まで（締め切り日当日を含む）
  const days = windowDays(ctx).filter((d) => !task.deadline || d <= task.deadline);
  const placed: Placement[] = [];
  const reserveDates: string[] = [];
  let remaining = hours;

  // 1回目: 1日1枠の空きを守る
  // 2回目: 締め切りが2週間の中にあるタスクだけ、空き枠も使って間に合わせる
  const lastDay = addDays(ctx.clock.today, (ctx.days ?? SCHEDULE_DAYS) - 1);
  const passes = task.deadline && task.deadline <= lastDay ? [false, true] : [false];

  for (const relaxed of passes) {
    while (remaining > EPS) {
      let best: { date: string; slot: Slot; score: number } | null = null;

      for (let dayIndex = 0; dayIndex < days.length; dayIndex++) {
        const date = days[dayIndex];
        // ルール6: 使えない枠は候補にしない
        const usable = slots.filter((s) => isPlaceable(date, s, ctx));
        const free = usable.filter((s) => !occupied.has(slotKey(date, s.start)));
        if (free.length === 0) continue;
        // ルール5: 置いたあとも1枠は空いているように
        if (!relaxed && free.length < 2) continue;

        const load = usable.length - free.length;
        const sameTaskToday =
          existingForTask.filter((p) => p.date === date).length + placed.filter((p) => p.date === date).length;

        for (const slot of free) {
          // 点数が小さいほど良い枠
          let score = 0;
          score += sameTaskToday * 100; // ルール4: 同じタスクを同じ日に重ねない
          if (task.timePref !== 'any' && slotPeriod(slot) !== task.timePref) score += 10; // ルール3
          score += load * 2; // 混んでいる日は避ける
          if (slotLength(slot) < remaining - EPS) score += 3; // 短い枠で細切れにしない
          score += dayIndex; // 同じ条件なら早い日
          score += slot.start * 0.01; // 同じ条件なら早い時間
          if (!best || score < best.score) best = { date, slot, score };
        }
      }

      if (!best) break;
      const hrs = Math.min(remaining, slotLength(best.slot));
      placed.push({
        id: newId(),
        taskId: task.id,
        date: best.date,
        slotStart: best.slot.start,
        hours: round2(hrs),
        pinned: false,
      });
      occupied.add(slotKey(best.date, best.slot.start));
      remaining -= hrs;
      if (relaxed) reserveDates.push(best.date);
    }
  }

  return { placed, remaining: Math.max(0, round2(remaining)), reserveDates };
}

function unscheduledReason(task: Task, ctx: ScheduleContext): UnscheduledReason {
  const lastDay = addDays(ctx.clock.today, (ctx.days ?? SCHEDULE_DAYS) - 1);
  return task.deadline && task.deadline <= lastDay ? 'deadline' : 'capacity';
}

/**
 * スケジュールを作り直す。
 * - 固定（pinned）のブロックと、過去のブロックはそのまま残す
 * - それ以外は外して、未完了のタスクを置き直す
 */
export function buildSchedule(tasks: Task[], placements: Placement[], ctx: ScheduleContext): ScheduleResult {
  const taskIds = new Set(tasks.map((t) => t.id));

  const kept: Placement[] = [];
  for (const p of placements) {
    if (!taskIds.has(p.taskId)) continue;
    if (isFrozen(p, ctx)) {
      kept.push(p);
      continue;
    }
    if (!p.pinned) continue;
    const slot = findSlot(ctx.settings, p.slotStart);
    if (slot && isSlotUsable(p.date, slot, ctx.settings, ctx.overrides) && p.hours <= slotLength(slot) + EPS) {
      kept.push(p);
    }
  }

  const occupied = new Set(kept.map((p) => slotKey(p.date, p.slotStart)));
  const result: Placement[] = [...kept];
  const unscheduled: Unscheduled[] = [];
  const reserveUsed: ReserveUse[] = [];

  const active = tasks.filter((t) => !t.done).sort(compareTasks);
  for (const task of active) {
    const own = result.filter((p) => p.taskId === task.id);
    const remaining = round2(task.hours - own.reduce((sum, p) => sum + p.hours, 0));
    if (remaining <= EPS) continue;

    if (task.deadline && task.deadline < ctx.clock.today) {
      unscheduled.push({ taskId: task.id, taskName: task.name, missingHours: remaining, reason: 'overdue' });
      continue;
    }

    const r = placeHours(task, remaining, occupied, own, ctx);
    result.push(...r.placed);
    for (const date of new Set(r.reserveDates)) {
      reserveUsed.push({ taskId: task.id, taskName: task.name, date });
    }
    if (r.remaining > EPS) {
      unscheduled.push({
        taskId: task.id,
        taskName: task.name,
        missingHours: r.remaining,
        reason: unscheduledReason(task, ctx),
      });
    }
  }

  return { placements: result, unscheduled, reserveUsed };
}

/**
 * バイトの日を追加した・設定を変えたなどで「置けない枠」に入ってしまったブロックを、
 * 空いている別の枠へ移す。ほかのブロックは動かさない。
 */
export function relocateInvalid(tasks: Task[], placements: Placement[], ctx: ScheduleContext): RelocateResult {
  const invalid = findInvalidPlacements(placements, ctx);
  if (invalid.length === 0) return { placements, moved: [], failed: [] };

  const invalidIds = new Set(invalid.map((p) => p.id));
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const result = placements.filter((p) => !invalidIds.has(p.id));
  const occupied = new Set(result.map((p) => slotKey(p.date, p.slotStart)));
  const moved: Move[] = [];
  const failedMap = new Map<string, Unscheduled>();

  const ordered = [...invalid].sort((a, b) => {
    const ta = taskMap.get(a.taskId);
    const tb = taskMap.get(b.taskId);
    if (ta && tb && ta !== tb) return compareTasks(ta, tb);
    return a.date < b.date ? -1 : a.date > b.date ? 1 : a.slotStart - b.slotStart;
  });

  for (const p of ordered) {
    const task = taskMap.get(p.taskId);
    if (!task || task.done) continue; // 削除済み・完了済みは移さずに外す

    const own = result.filter((q) => q.taskId === task.id);
    const r = placeHours(task, p.hours, occupied, own, ctx);
    result.push(...r.placed);
    if (r.placed.length > 0) {
      moved.push({
        taskId: task.id,
        taskName: task.name,
        from: { date: p.date, slotStart: p.slotStart },
        to: r.placed.map((q) => ({ date: q.date, slotStart: q.slotStart })),
      });
    }
    if (r.remaining > EPS) {
      const prev = failedMap.get(task.id);
      failedMap.set(task.id, {
        taskId: task.id,
        taskName: task.name,
        missingHours: round2((prev?.missingHours ?? 0) + r.remaining),
        reason: task.deadline && task.deadline < ctx.clock.today ? 'overdue' : unscheduledReason(task, ctx),
      });
    }
  }

  return { placements: result, moved, failed: [...failedMap.values()] };
}

export type MoveCheck = { ok: true } | { ok: false; reason: string };

/** ドラッグ＆ドロップで、そのブロックをその枠へ動かせるか */
export function canMoveTo(
  placements: Placement[],
  placementId: string,
  date: string,
  slotStart: number,
  ctx: ScheduleContext,
): MoveCheck {
  const p = placements.find((q) => q.id === placementId);
  if (!p) return { ok: false, reason: 'ブロックが見つかりません' };
  if (isFrozen(p, ctx)) return { ok: false, reason: 'すでに始まった枠のブロックは動かせません' };
  const slot = findSlot(ctx.settings, slotStart);
  if (!slot) return { ok: false, reason: 'その枠はありません' };
  if (isPast(date, slot, ctx.clock)) return { ok: false, reason: 'すでに始まった枠には移せません' };
  const reason = slotBlockReason(date, slot, ctx.settings, ctx.overrides);
  if (reason === 'work') {
    return { ok: false, reason: `バイトの日は ${ctx.settings.workCutoff}:00 以降にかかる枠は使えません` };
  }
  if (reason === 'blocked') return { ok: false, reason: 'この枠は「使わない枠」に設定されています' };
  if (p.hours > slotLength(slot) + EPS) {
    return { ok: false, reason: `この枠は${slotLength(slot)}時間しかないため、${p.hours}時間分のブロックは入りません` };
  }
  if (placements.some((q) => q.id !== p.id && q.date === date && q.slotStart === slotStart)) {
    return { ok: false, reason: 'その枠にはすでに別のタスクが入っています' };
  }
  return { ok: true };
}

/** ブロックを動かして「固定」にする */
export function movePlacement(
  placements: Placement[],
  placementId: string,
  date: string,
  slotStart: number,
  ctx: ScheduleContext,
): { ok: true; placements: Placement[] } | { ok: false; reason: string } {
  const check = canMoveTo(placements, placementId, date, slotStart, ctx);
  if (!check.ok) return check;
  return {
    ok: true,
    placements: placements.map((p) => (p.id === placementId ? { ...p, date, slotStart, pinned: true } : p)),
  };
}
