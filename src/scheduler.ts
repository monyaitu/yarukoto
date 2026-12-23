// 自動スケジュールの計算（画面とは独立。src/scheduler.test.ts でテストしている）
//
// タスクは「今日から締め切り日まで、毎日 1日あたりの時間 ずつ」入れる。締め切りがなければずっと毎日。
// （計算するのはカレンダーに表示する2週間分。日がたって作り直すと、その先の日にも入る）
//
// ルール
//  1. 1日ずつ、タスクが順番に枠を取る。どのタスクが先に取るかは日ごとに入れ替わる
//     （重要度が同じなら1日ごとに交互。高:中:低 = 3:2:1 の割合で先に取れる日が多くなる）
//  2. 締め切り日より後には入れない
//  3. 希望の時間帯があればなるべくその枠へ
//  4. 同じ日の分は、なるべく続いた枠にまとめる
//  5. 1日に最低1枠は空きを残す（締め切りが2週間の中にあるタスクだけ、足りないときは空き枠も使う）
//  6. バイトの日に使えない枠・使わない枠には絶対に置かない
//  7. 枠が足りないときは、重要度が低いタスクから「1日おき」「3日に1回」に減らす（一番重要度が高いタスクは毎日のまま）
//  8. それでも入らなかった分は unscheduled として返す（画面で警告）

import { addDays, dateRange, parseDate, toDateStr } from './dateUtils';
import { eventAt, findSlot, getSlots, isPast, isSlotUsable, slotBlockReason, slotLength, slotPeriod } from './slots';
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
  /** 入らなかった時間の合計 */
  missingHours: number;
  /** 入りきらなかった日数 */
  missingDays: number;
  reason: UnscheduledReason;
}

export interface ReserveUse {
  taskId: string;
  taskName: string;
  date: string;
}

/** 枠が足りない日に休みにしたタスク */
export interface Thinned {
  taskId: string;
  taskName: string;
  /** 休みにした日数 */
  skippedDays: number;
}

export interface ScheduleResult {
  placements: Placement[];
  unscheduled: Unscheduled[];
  /** 枠が足りない日に休みにしたタスク */
  thinned: Thinned[];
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

/** 並べ方の基本（同点のときの決め方）: 締め切りが近い順 → 優先度が高い順 → 先に登録した順 */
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

/** 締め切りが2週間の中にあるか（あるタスクだけ、足りないときに空き枠も使える） */
function deadlineInWindow(task: Task, ctx: ScheduleContext): boolean {
  return task.deadline !== null && task.deadline <= windowEnd(ctx);
}

function unscheduledReason(task: Task, ctx: ScheduleContext): UnscheduledReason {
  if (task.deadline !== null && task.deadline < ctx.clock.today) return 'overdue';
  return deadlineInWindow(task, ctx) ? 'deadline' : 'capacity';
}

/** 過去（すでに始まった枠）のブロック。作り直しても動かさない */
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

  private isAdjacent(date: string, slot: Slot): boolean {
    return (this.rangesByDay.get(date) ?? []).some((r) => r.end === slot.start || r.start === slot.end);
  }

  /** 「この時間帯だけ」のタスクなら、その時間帯の枠かどうか */
  private allowedPeriod(slot: Slot): boolean {
    return !this.task.timeStrict || this.task.timePref === 'any' || slotPeriod(slot) === this.task.timePref;
  }

  private freeSlots(date: string): Slot[] {
    return this.slots.filter(
      (s) => isPlaceable(date, s, this.ctx) && !this.occupied.has(slotKey(date, s.start)),
    );
  }

  /** このタスクを置く日（今日〜締め切り日。2週間の外と、使える枠が1つもない日は除く） */
  candidateDays(): string[] {
    const end = windowEnd(this.ctx);
    const last = this.task.deadline !== null && this.task.deadline < end ? this.task.deadline : end;
    return dateRange(this.ctx.clock.today, this.ctx.days ?? SCHEDULE_DAYS).filter(
      (d) => d <= last && this.slots.some((s) => isPlaceable(d, s, this.ctx)),
    );
  }

  private put(date: string, slot: Slot, hours: number, relaxed: boolean): number {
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
      const allFree = this.freeSlots(date);
      const free = allFree.filter((s) => this.allowedPeriod(s));
      if (free.length === 0 || (!relaxed && allFree.length < 2)) break; // ルール5（空けておく1枠は、どの時間帯でもよい）
      let best = free[0];
      let bestScore = Infinity;
      for (const slot of free) {
        let score = slot.start * 0.01; // 同じ条件なら早い時間
        if (this.task.timePref !== 'any' && slotPeriod(slot) !== this.task.timePref) score += 10; // ルール3
        if (this.isAdjacent(date, slot)) score -= 5; // ルール4: 続けて置く
        if (slotLength(slot) < left - EPS) score += 3; // 短い枠で細切れにしない
        if (score < bestScore) {
          best = slot;
          bestScore = score;
        }
      }
      left -= this.put(date, best, left, relaxed);
    }
    return round2(want - left);
  }

  /**
   * その日の足りない分を置く。戻り値: 置けなかった時間
   * @param want その日に置きたい時間（省略時は「1日あたりの時間 − すでに入っている時間」）
   */
  fillDayToQuota(date: string, want = round2(this.task.dailyHours - this.hoursOn(date))): number {
    if (want <= EPS) return 0;
    let got = this.fillDay(date, want, false);
    if (got < want - EPS && deadlineInWindow(this.task, this.ctx)) got += this.fillDay(date, want - got, true);
    return Math.max(0, round2(want - got));
  }
}

/** 重要度ごとの「先に枠を取れる割合」 */
export const PRIORITY_WEIGHT = { high: 3, medium: 2, low: 1 } as const;
/** 順番の計算をさかのぼる最大日数 */
const ROTATION_LOOKBACK_DAYS = 365;

const createdDate = (t: Task) => toDateStr(new Date(t.createdAt));

/**
 * 日ごとに「どのタスクから先に枠を取るか」の順番を決める（ルール1）。
 * なめらかな重み付きラウンドロビン：毎日、各タスクに重要度の点を足し、点が一番多いタスクが先頭。
 * 先頭になったタスクはその日のタスク全員の点の合計を引かれる。
 * → 同じ重要度なら交互に、重要度に差があれば 3:2:1 の割合で先頭になる。
 * 作り直しても順番が変わらないよう、タスクを登録した日から数える。
 */
export function dailyOrder(tasks: Task[], dates: string[]): Map<string, Task[]> {
  const out = new Map<string, Task[]>();
  if (dates.length === 0 || tasks.length === 0) return out;
  const first = dates[0];
  const last = dates[dates.length - 1];
  const earliest = tasks.map(createdDate).reduce((a, b) => (a < b ? a : b));
  const lookbackStart = addDays(first, -ROTATION_LOOKBACK_DAYS);
  let d = earliest < lookbackStart ? lookbackStart : earliest < first ? earliest : first;

  const credit = new Map<string, number>(tasks.map((t) => [t.id, 0]));
  const wanted = new Set(dates);
  while (d <= last) {
    const active = tasks.filter((t) => createdDate(t) <= d && (t.deadline === null || d <= t.deadline));
    if (active.length > 0) {
      let total = 0;
      for (const t of active) {
        credit.set(t.id, (credit.get(t.id) ?? 0) + PRIORITY_WEIGHT[t.priority]);
        total += PRIORITY_WEIGHT[t.priority];
      }
      const order = [...active].sort((a, b) => (credit.get(b.id) ?? 0) - (credit.get(a.id) ?? 0) || compareTasks(a, b));
      credit.set(order[0].id, (credit.get(order[0].id) ?? 0) - total);
      if (wanted.has(d)) out.set(d, order);
    }
    d = addDays(d, 1);
  }
  return out;
}

/** 1日分の置き方（日ごとに別々に計算できる：ほかの日の置き方には影響しない） */
interface DayRun {
  placements: Placement[];
  /** タスクごとの入らなかった時間 */
  missing: Map<string, number>;
  /** 空き枠を使ったタスク */
  reserve: Set<string>;
  /** 間引きで休みにしたタスク */
  skipped: Set<string>;
}

interface Run {
  kept: Placement[];
  overdue: Unscheduled[];
  active: Task[];
  byDay: Map<string, DayRun>;
}

/** 消さずに残すブロック（過去のもの・固定したもの） */
function keptPlacements(tasks: Task[], placements: Placement[], ctx: ScheduleContext): Placement[] {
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
  return kept;
}

/**
 * 1通りの間引き方（everyDays: タスクごとに「N日に1回」）で、2週間分を1日ずつ置いてみる。
 * - 固定（pinned）のブロックと、過去のブロックはそのまま残す（その日の分として数える）
 * - それ以外は外して、未完了のタスクを置き直す
 */
function runOnce(tasks: Task[], kept: Placement[], ctx: ScheduleContext, everyDays: Map<string, number>): Run {
  const overdue: Unscheduled[] = [];
  const active: Task[] = [];
  for (const task of tasks.filter((t) => !t.done).sort(compareTasks)) {
    if (task.deadline !== null && task.deadline < ctx.clock.today) {
      overdue.push({ taskId: task.id, taskName: task.name, missingHours: 0, missingDays: 0, reason: 'overdue' });
    } else {
      active.push(task);
    }
  }

  const occupied = new Set(kept.map((p) => slotKey(p.date, p.slotStart)));
  const placers = new Map<string, TaskPlacer>();
  const candidates = new Map<string, Set<string>>();
  for (const task of active) {
    const placer = new TaskPlacer(task, ctx, occupied, kept.filter((p) => p.taskId === task.id));
    placers.set(task.id, placer);
    candidates.set(task.id, new Set(placer.candidateDays()));
  }
  const isThinDay = (task: Task, date: string) => {
    const k = everyDays.get(task.id) ?? 1;
    return k <= 1 || (dayNumber(date) + thinOffset(task, active, everyDays)) % k === 0;
  };

  const byDay = new Map<string, DayRun>();
  const dates = dateRange(ctx.clock.today, ctx.days ?? SCHEDULE_DAYS);
  const orders = dailyOrder(active, dates);
  for (const date of dates) {
    const run: DayRun = { placements: [], missing: new Map(), reserve: new Set(), skipped: new Set() };
    byDay.set(date, run);
    const todays: Task[] = [];
    for (const t of orders.get(date) ?? []) {
      if (!candidates.get(t.id)?.has(date)) continue;
      if (isThinDay(t, date)) todays.push(t);
      else run.skipped.add(t.id);
    }
    const before = new Map(todays.map((t) => [t.id, placers.get(t.id)!.placed.length]));
    // まず「1枠は空けておく」を守って順番に置く
    for (const task of todays) {
      const placer = placers.get(task.id)!;
      const want = round2(task.dailyHours - placer.hoursOn(date));
      if (want > EPS) placer.fillDay(date, want, false);
    }
    // 足りないぶんは、締め切りが2週間の中にあるタスクだけ空き枠も使う
    for (const task of todays) {
      const placer = placers.get(task.id)!;
      const want = round2(task.dailyHours - placer.hoursOn(date));
      if (want > EPS && deadlineInWindow(task, ctx)) placer.fillDay(date, want, true);
      const left = round2(task.dailyHours - placer.hoursOn(date));
      if (left > EPS) run.missing.set(task.id, left);
      if (placer.reserveDates.includes(date)) run.reserve.add(task.id);
      run.placements.push(...placer.placed.slice(before.get(task.id)));
    }
  }
  return { kept, overdue, active, byDay };
}

/** 2000-01-03 から何日目か（「1日おき」の日を、作り直しても変わらないように決めるため） */
function dayNumber(date: string): number {
  return Math.round((parseDate(date).getTime() - parseDate('2000-01-03').getTime()) / 86400000);
}

/** 同じ回数に減らしたタスク同士が同じ日に重ならないよう、入る日をずらす */
function thinOffset(task: Task, all: Task[], everyDays: Map<string, number>): number {
  const k = everyDays.get(task.id) ?? 1;
  if (k <= 1) return 0;
  const same = all.filter((t) => (everyDays.get(t.id) ?? 1) === k).sort((a, b) => a.createdAt - b.createdAt);
  return same.findIndex((t) => t.id === task.id) % k;
}

const THIN_STEPS = [2, 3];
const sumMissing = (d: DayRun) => round2([...d.missing.values()].reduce((a, b) => a + b, 0));

/**
 * スケジュールを作り直す（ルール7）。
 * 間引かない置き方と、重要度が低いタスクから「1日おき」→「3日に1回」に減らした置き方をいくつか作り、
 * 日ごとに「入らない時間がいちばん少ない置き方」を選ぶ（同じなら間引きが少ないほう）。
 * → 全部入る日は、重要度が低いタスクも毎日入る。混んでいる日だけ、重要度が低いタスクが休みになる。
 * 一番重要度が高いタスクは間引かない。
 */
export function buildSchedule(tasks: Task[], placements: Placement[], ctx: ScheduleContext): ScheduleResult {
  const kept = keptPlacements(tasks, placements, ctx);
  const active = tasks.filter((t) => !t.done && (t.deadline === null || t.deadline >= ctx.clock.today));
  const ranks = [...new Set(active.map((t) => PRIORITY_RANK[t.priority]))].sort((a, b) => b - a); // 低い重要度から
  const lowerRanks = ranks.slice(0, Math.max(0, ranks.length - 1)); // 一番上の重要度は減らさない

  const plans: Map<string, number>[] = [new Map()];
  for (const rank of lowerRanks) {
    for (const k of THIN_STEPS) {
      const next = new Map(plans[plans.length - 1]);
      for (const t of active) if (PRIORITY_RANK[t.priority] === rank) next.set(t.id, k);
      plans.push(next);
    }
  }
  const runs = plans.map((plan) => runOnce(tasks, kept, ctx, plan));
  const base = runs[0];

  const result: Placement[] = [...kept];
  const missing = new Map<string, { hours: number; days: number }>();
  const reserveUsed: ReserveUse[] = [];
  const skippedDays = new Map<string, number>();
  const names = new Map(base.active.map((t) => [t.id, t.name]));

  for (const [date, baseDay] of base.byDay) {
    let day = baseDay;
    let dayMissing = sumMissing(baseDay);
    for (const run of runs.slice(1)) {
      if (dayMissing <= EPS) break;
      const cand = run.byDay.get(date)!;
      const m = sumMissing(cand);
      if (m < dayMissing - EPS) {
        day = cand;
        dayMissing = m;
      }
    }
    result.push(...day.placements);
    for (const [id, h] of day.missing) {
      const cur = missing.get(id) ?? { hours: 0, days: 0 };
      missing.set(id, { hours: cur.hours + h, days: cur.days + 1 });
    }
    for (const id of day.reserve) reserveUsed.push({ taskId: id, taskName: names.get(id) ?? '', date });
    for (const id of day.skipped) skippedDays.set(id, (skippedDays.get(id) ?? 0) + 1);
  }

  const unscheduled: Unscheduled[] = [...base.overdue];
  for (const task of base.active) {
    const m = missing.get(task.id);
    if (m && m.hours > EPS) {
      unscheduled.push({
        taskId: task.id,
        taskName: task.name,
        missingHours: round2(m.hours),
        missingDays: m.days,
        reason: unscheduledReason(task, ctx),
      });
    }
  }
  const thinned: Thinned[] = base.active
    .filter((t) => (skippedDays.get(t.id) ?? 0) > 0)
    .map((t) => ({ taskId: t.id, taskName: t.name, skippedDays: skippedDays.get(t.id)! }));

  return { placements: result, unscheduled, thinned, reserveUsed };
}

/**
 * バイトの日を追加した・設定を変えたなどで「置けない枠」に入ってしまったブロックを、
 * 同じ日の空いている別の枠へ移す。ほかのブロックは動かさない。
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

    const placer = new TaskPlacer(task, ctx, occupied, result.filter((q) => q.taskId === task.id));
    const canUseDay = placer.candidateDays().includes(p.date);
    const missing = canUseDay ? placer.fillDayToQuota(p.date, p.hours) : p.hours;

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
        missingDays: (prev?.missingDays ?? 0) + 1,
        reason: unscheduledReason(task, ctx),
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
  if (reason === 'event') return { ok: false, reason: `この枠には「${eventAt(date, slot, ctx.settings)?.name}」の予定があります` };
  if (reason === 'lunch') return { ok: false, reason: 'この枠は昼休みです' };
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
