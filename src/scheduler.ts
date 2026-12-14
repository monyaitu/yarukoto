// 自動スケジュールの計算（画面とは独立。src/scheduler.test.ts でテストしている）
//
// ルール
//  1. 締め切りが近い → 優先度が高い の順に配置
//  2. 締め切りのあるタスクは締め切り日までに配置
//  3. 希望の時間帯があればなるべくその枠へ
//  4. タスクは締め切り（なければ2週間）までの間に、なるべく均等に散らす
//     - 合計時間のタスク：「1日あたりの時間」ごとに区切って、等間隔の日に置く
//     - 毎日のタスク：締め切り日まで毎日「1日あたりの時間」を置く
//  5. 1日に最低1枠は空きを残す（締め切りに間に合わないときだけ、空き枠も使う）
//  6. バイトの日に使えない枠・使わない枠には絶対に置かない
//  7. 入らなかったタスクは unscheduled として返す（画面で警告）

import { addDays, dateRange } from './dateUtils';
import { findSlot, getSlots, isPast, isSlotUsable, slotBlockReason, slotLength, slotPeriod } from './slots';
import type { Placement, Settings, Slot, Task, WorkOverrides } from './types';

export const SCHEDULE_DAYS = 14;
/** 「1日あたりの時間」が空欄のタスクを、1日に何時間ずつ入れるか */
export const DEFAULT_DAILY_HOURS = 3;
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

const round2 = (n: number) => Math.round(n * 100) / 100;

function windowEnd(ctx: ScheduleContext): string {
  return addDays(ctx.clock.today, (ctx.days ?? SCHEDULE_DAYS) - 1);
}

/** 締め切りが2週間の中にあるか（あるタスクだけ、間に合わないときに空き枠も使える） */
function deadlineInWindow(task: Task, ctx: ScheduleContext): boolean {
  return task.deadline !== null && task.deadline <= windowEnd(ctx);
}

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

/**
 * 1つのタスクを枠に置いていく係。
 * occupied（ほかのタスクも含めて埋まっている枠）は書き換える。
 */
class TaskPlacer {
  readonly placed: Placement[] = [];
  readonly reserveDates: string[] = [];
  private readonly hoursByDay = new Map<string, number>();
  /** その日にこのタスクが入っている時間帯（続けて置くために使う） */
  private readonly rangesByDay = new Map<string, Slot[]>();
  private readonly slots: Slot[];

  constructor(
    private readonly task: Task,
    private readonly ctx: ScheduleContext,
    private readonly occupied: Set<string>,
    existing: Placement[],
  ) {
    this.slots = getSlots(ctx.settings);
    for (const p of existing) {
      const slot = findSlot(ctx.settings, p.slotStart) ?? { start: p.slotStart, end: p.slotStart + p.hours };
      this.count(p.date, slot, p.hours);
    }
  }

  private count(date: string, slot: Slot, hours: number) {
    this.hoursByDay.set(date, (this.hoursByDay.get(date) ?? 0) + hours);
    this.rangesByDay.set(date, [...(this.rangesByDay.get(date) ?? []), slot]);
  }

  /** その日にこのタスクがすでに何時間入っているか */
  hoursOn(date: string): number {
    return this.hoursByDay.get(date) ?? 0;
  }

  /** その枠が、同じ日のこのタスクの枠のすぐ前かすぐ後か */
  isAdjacent(date: string, slot: Slot): boolean {
    return (this.rangesByDay.get(date) ?? []).some((r) => r.end === slot.start || r.start === slot.end);
  }

  /** その日の、使える枠と空いている枠 */
  daySlots(date: string): { usable: Slot[]; free: Slot[] } {
    const usable = this.slots.filter((s) => isPlaceable(date, s, this.ctx));
    const free = usable.filter((s) => !this.occupied.has(slotKey(date, s.start)));
    return { usable, free };
  }

  /** その日の混み具合（埋まっている時間 ÷ 3。枠の長さによらず同じ物差しにする） */
  load(usable: Slot[], free: Slot[]): number {
    const sum = (ss: Slot[]) => ss.reduce((s, x) => s + slotLength(x), 0);
    return (sum(usable) - sum(free)) / 3;
  }

  /** このタスクを置ける日（今日〜締め切り日。2週間の外は除く。使える枠が1つもない日も除く） */
  candidateDays(): string[] {
    const last = this.task.deadline && this.task.deadline < windowEnd(this.ctx) ? this.task.deadline : windowEnd(this.ctx);
    return dateRange(this.ctx.clock.today, this.ctx.days ?? SCHEDULE_DAYS).filter(
      (d) => d <= last && this.daySlots(d).usable.length > 0,
    );
  }

  /** slot を含む「続いて空いている枠」の合計時間 */
  freeRunHours(slot: Slot, free: Slot[]): number {
    const byStart = new Map(free.map((s) => [s.start, s]));
    const byEnd = new Map(free.map((s) => [s.end, s]));
    let total = slotLength(slot);
    for (let cur = byEnd.get(slot.start); cur; cur = byEnd.get(cur.start)) total += slotLength(cur);
    for (let cur = byStart.get(slot.end); cur; cur = byStart.get(cur.end)) total += slotLength(cur);
    return total;
  }

  prefMismatch(slot: Slot): boolean {
    return this.task.timePref !== 'any' && slotPeriod(slot) !== this.task.timePref;
  }

  put(date: string, slot: Slot, hours: number, relaxed: boolean) {
    const h = round2(Math.min(hours, slotLength(slot)));
    this.placed.push({ id: newId(), taskId: this.task.id, date, slotStart: slot.start, hours: h, pinned: false });
    this.occupied.add(slotKey(date, slot.start));
    this.count(date, slot, h);
    if (relaxed) this.reserveDates.push(date);
    return h;
  }

  /** その日に want 時間まで置き、置けた時間を返す。relaxed=false のときは1枠の空きを残す */
  fillDay(date: string, want: number, relaxed: boolean): number {
    let left = want;
    while (left > EPS) {
      const { free } = this.daySlots(date);
      if (free.length === 0 || (!relaxed && free.length < 2)) break;
      let best = free[0];
      let bestScore = Infinity;
      for (const slot of free) {
        const score =
          (this.prefMismatch(slot) ? 10 : 0) +
          (this.isAdjacent(date, slot) ? -5 : 0) + // 同じタスクの枠に続けて置く
          (slotLength(slot) < left - EPS ? 3 : 0) +
          slot.start * 0.01;
        if (score < bestScore) {
          best = slot;
          bestScore = score;
        }
      }
      left -= this.put(date, best, left, relaxed);
    }
    return round2(want - left);
  }
}

/**
 * 合計時間のタスクを置く。
 * 「1日あたりの時間」（なければ3時間）ごとに区切り、候補日の中に等間隔に散らす。
 * 同じ日の分は、なるべく続いた枠にまとめる。
 * 散らしきれなかった分は、空いている日に詰める（締め切りが近ければ空き枠も使う）。
 * 戻り値: 置けなかった時間
 */
function placeTotal(placer: TaskPlacer, task: Task, hours: number, ctx: ScheduleContext, anchorDate?: string): number {
  let remaining = hours;
  const perDay = task.dailyHours ?? DEFAULT_DAILY_HOURS;
  const days = placer.candidateDays();

  // --- 1回目: 等間隔の目標日の近くに置く（1日1枠の空きは必ず残す） ---
  if (days.length > 0 && remaining > EPS) {
    const n = Math.ceil(remaining / perDay - EPS);
    let targets: number[];
    if (anchorDate !== undefined) {
      // 移し直しのときは、元の日のなるべく近くへ
      let idx = days.findIndex((d) => d >= anchorDate);
      if (idx < 0) idx = days.length - 1;
      targets = [idx];
    } else {
      targets = Array.from({ length: n }, (_, k) => Math.floor((k * days.length) / n));
    }

    for (let k = 0; k < n && remaining > EPS; k++) {
      const target = targets[Math.min(k, targets.length - 1)];
      let best: { date: string; slot: Slot; score: number } | null = null;
      for (let di = 0; di < days.length; di++) {
        const date = days[di];
        const capLeft = perDay - placer.hoursOn(date);
        if (capLeft <= EPS) continue;
        const { usable, free } = placer.daySlots(date);
        if (free.length < 2) continue; // ルール5
        const load = placer.load(usable, free);
        const want = Math.min(remaining, capLeft);
        for (const slot of free) {
          let score = Math.abs(di - target); // 目標日から離れるほど悪い
          score += load * 1.5; // 混んでいる日は避ける
          if (placer.prefMismatch(slot)) score += 2; // ルール3
          if (placer.freeRunHours(slot, free) < want - EPS) score += 0.5; // 続けて置けない
          if (placer.isAdjacent(date, slot)) score -= 0.5;
          score += slot.start * 0.001;
          if (!best || score < best.score) best = { date, slot, score };
        }
      }
      if (!best) break;
      const want = Math.min(remaining, perDay - placer.hoursOn(best.date));
      const first = placer.put(best.date, best.slot, want, false);
      remaining -= first;
      if (want - first > EPS) remaining -= placer.fillDay(best.date, want - first, false);
    }
  }

  // --- 2回目: 残りを空いている日に詰める（1日の上限は「1日あたりの時間」。なければ上限なし） ---
  if (remaining > EPS) {
    const cap = task.dailyHours ?? Infinity;
    const passes = deadlineInWindow(task, ctx) ? [false, true] : [false];
    for (const relaxed of passes) {
      while (remaining > EPS) {
        let best: { date: string; slot: Slot; score: number } | null = null;
        for (let di = 0; di < days.length; di++) {
          const date = days[di];
          if (cap - placer.hoursOn(date) <= EPS) continue;
          const { usable, free } = placer.daySlots(date);
          if (free.length === 0 || (!relaxed && free.length < 2)) continue;
          const load = placer.load(usable, free);
          for (const slot of free) {
            let score = Math.ceil(placer.hoursOn(date) / 3 - EPS) * 100; // 同じ日に重ねない（3時間ごとに）
            if (placer.prefMismatch(slot)) score += 10;
            if (placer.isAdjacent(date, slot)) score -= 5;
            score += load * 2;
            if (slotLength(slot) < Math.min(remaining, 3) - EPS) score += 3;
            score += di;
            score += slot.start * 0.01;
            if (!best || score < best.score) best = { date, slot, score };
          }
        }
        if (!best) break;
        remaining -= placer.put(best.date, best.slot, Math.min(remaining, cap - placer.hoursOn(best.date)), relaxed);
      }
    }
  }

  return Math.max(0, round2(remaining));
}

/**
 * 毎日のタスクを置く。候補日すべてに dailyHours ずつ。
 * 戻り値: 置けなかった時間の合計
 */
function placeDaily(placer: TaskPlacer, task: Task, ctx: ScheduleContext, onlyDate?: string): number {
  const perDay = task.dailyHours ?? DEFAULT_DAILY_HOURS;
  const relaxedOk = deadlineInWindow(task, ctx);
  let missing = 0;
  for (const date of placer.candidateDays()) {
    if (onlyDate !== undefined && date !== onlyDate) continue;
    const want = round2(perDay - placer.hoursOn(date));
    if (want <= EPS) continue;
    let got = placer.fillDay(date, want, false);
    if (got < want - EPS && relaxedOk) got += placer.fillDay(date, want - got, true);
    missing += want - got;
  }
  return Math.max(0, round2(missing));
}

function unscheduledReason(task: Task, ctx: ScheduleContext): UnscheduledReason {
  return deadlineInWindow(task, ctx) ? 'deadline' : 'capacity';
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

    if (task.deadline && task.deadline < ctx.clock.today) {
      const left = task.mode === 'daily' ? task.dailyHours ?? 0 : round2(task.hours - own.reduce((s, p) => s + p.hours, 0));
      if (left > EPS) unscheduled.push({ taskId: task.id, taskName: task.name, missingHours: left, reason: 'overdue' });
      continue;
    }

    const placer = new TaskPlacer(task, ctx, occupied, own);
    let missing: number;
    if (task.mode === 'daily') {
      missing = placeDaily(placer, task, ctx);
    } else {
      const remaining = round2(task.hours - own.reduce((sum, p) => sum + p.hours, 0));
      if (remaining <= EPS) continue;
      missing = placeTotal(placer, task, remaining, ctx);
    }

    result.push(...placer.placed);
    for (const date of new Set(placer.reserveDates)) {
      reserveUsed.push({ taskId: task.id, taskName: task.name, date });
    }
    if (missing > EPS) {
      unscheduled.push({ taskId: task.id, taskName: task.name, missingHours: missing, reason: unscheduledReason(task, ctx) });
    }
  }

  return { placements: result, unscheduled, reserveUsed };
}

/**
 * バイトの日を追加した・設定を変えたなどで「置けない枠」に入ってしまったブロックを、
 * 空いている別の枠へ移す。ほかのブロックは動かさない。
 * - 合計時間のタスク：元の日のなるべく近くへ
 * - 毎日のタスク：同じ日のほかの枠へ（入らなければ警告）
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
    const placer = new TaskPlacer(task, ctx, occupied, own);
    let missing: number;
    if (task.mode === 'daily') {
      // 同じ日に、外した分（p.hours）だけ置き直す
      placeDaily(placer, { ...task, dailyHours: placer.hoursOn(p.date) + p.hours }, ctx, p.date);
      missing = round2(p.hours - placer.placed.reduce((s, q) => s + q.hours, 0));
    } else {
      missing = placeTotal(placer, task, p.hours, ctx, p.date);
    }

    result.push(...placer.placed);
    if (placer.placed.length > 0) {
      moved.push({
        taskId: task.id,
        taskName: task.name,
        from: { date: p.date, slotStart: p.slotStart },
        to: placer.placed.map((q) => ({ date: q.date, slotStart: q.slotStart })),
      });
    }
    if (missing > EPS) {
      const prev = failedMap.get(task.id);
      failedMap.set(task.id, {
        taskId: task.id,
        taskName: task.name,
        missingHours: round2((prev?.missingHours ?? 0) + missing),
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
