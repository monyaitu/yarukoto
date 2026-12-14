import { describe, expect, it } from 'vitest';
import { addDays, dateRange, weekdayOf } from './dateUtils';
import {
  buildSchedule,
  canMoveTo,
  movePlacement,
  relocateInvalid,
  type ScheduleContext,
} from './scheduler';
import { getSlots, isWorkDay } from './slots';
import { DEFAULT_SETTINGS, type Placement, type Settings, type Task } from './types';

// 2026-12-14 は月曜日
const TODAY = '2026-12-14';

let seq = 0;
function task(partial: Partial<Task> & { name: string }): Task {
  seq += 1;
  return {
    id: `t${seq}`,
    mode: 'total',
    hours: 3,
    dailyHours: null,
    deadline: null,
    priority: 'medium',
    timePref: 'any',
    memo: '',
    done: false,
    createdAt: seq,
    ...partial,
  };
}

/**
 * ここより下のテストの多くは、ルールを確かめやすい「3時間枠」で書いている（slotLength: 3）。
 * 1時間枠（アプリの初期設定）のテストは「1時間枠」の describe にまとめている。
 */
function ctx(partial: Partial<ScheduleContext> = {}, settings: Partial<Settings> = {}): ScheduleContext {
  return {
    settings: { ...DEFAULT_SETTINGS, slotLength: 3, ...settings },
    overrides: {},
    clock: { today: TODAY, hour: 0 },
    ...partial,
  };
}

/** 枠を埋めるためにたくさんのタスクを作る */
function manyTasks(n: number, extra: Partial<Task> = {}): Task[] {
  return Array.from({ length: n }, (_, i) => task({ name: `タスク${i}`, ...extra }));
}

function totalHours(placements: Placement[], taskId: string): number {
  return placements.filter((p) => p.taskId === taskId).reduce((s, p) => s + p.hours, 0);
}

describe('時間枠', () => {
  it('初期設定は 10:00〜19:00 を1時間ごとに分けた9枠', () => {
    const slots = getSlots(DEFAULT_SETTINGS);
    expect(slots).toHaveLength(9);
    expect(slots[0]).toEqual({ start: 10, end: 11 });
    expect(slots[8]).toEqual({ start: 18, end: 19 });
  });

  it('3時間枠では 10-13 / 13-16 / 16-19 の3枠', () => {
    expect(getSlots({ ...DEFAULT_SETTINGS, slotLength: 3 })).toEqual([
      { start: 10, end: 13 },
      { start: 13, end: 16 },
      { start: 16, end: 19 },
    ]);
  });

  it('割り切れない活動時間では最後に短い枠を作る', () => {
    expect(getSlots({ ...DEFAULT_SETTINGS, slotLength: 3, dayStart: 9, dayEnd: 20 })).toEqual([
      { start: 9, end: 12 },
      { start: 12, end: 15 },
      { start: 15, end: 18 },
      { start: 18, end: 20 },
    ]);
  });
});

describe('バイトの日（17:00 以降の枠に入らない）', () => {
  it('日付で指定したバイトの日には 16-19 の枠にタスクが入らない', () => {
    const days = dateRange(TODAY, 14);
    const overrides = Object.fromEntries(days.map((d) => [d, true]));
    const tasks = manyTasks(40, { timePref: 'evening' }); // 夕方希望でも入らないこと
    const r = buildSchedule(tasks, [], ctx({ overrides }));

    expect(r.placements.length).toBeGreaterThan(0);
    for (const p of r.placements) {
      expect(p.slotStart).not.toBe(16);
    }
  });

  it('締め切りが迫っていて空き枠を使うときでも、バイトの日の 17:00 以降には入らない', () => {
    const c = ctx({ overrides: { [TODAY]: true } });
    const t = task({ name: '今日締め切り', hours: 9, deadline: TODAY, priority: 'high' });
    const r = buildSchedule([t], [], c);

    expect(r.placements.every((p) => p.slotStart !== 16)).toBe(true);
    expect(totalHours(r.placements, t.id)).toBe(6); // 10-13, 13-16 だけ
    expect(r.unscheduled).toEqual([
      expect.objectContaining({ taskId: t.id, reason: 'deadline', missingHours: 3 }),
    ]);
  });

  it('曜日で指定したバイト（毎週月・水）でも 17:00 以降には入らない', () => {
    const c = ctx({}, { workWeekdays: [1, 3] });
    const r = buildSchedule(manyTasks(40), [], c);
    const workPlacements = r.placements.filter((p) => [1, 3].includes(weekdayOf(p.date)));

    expect(workPlacements.length).toBeGreaterThan(0);
    expect(workPlacements.every((p) => p.slotStart !== 16)).toBe(true);
  });

  it('日付ごとの設定は曜日の設定より優先される', () => {
    const s = { ...DEFAULT_SETTINGS, workWeekdays: [1] };
    expect(isWorkDay(TODAY, s, {})).toBe(true);
    expect(isWorkDay(TODAY, s, { [TODAY]: false })).toBe(false);
  });

  it('「17:00」を 15:00 に変えると 13-16 の枠も使えなくなる', () => {
    const days = dateRange(TODAY, 14);
    const overrides = Object.fromEntries(days.map((d) => [d, true]));
    // 使える枠が1日1つだけになるので、締め切りのあるタスクで空き枠も使わせる
    const tasks = manyTasks(40, { deadline: addDays(TODAY, 13) });
    const r = buildSchedule(tasks, [], ctx({ overrides }, { workCutoff: 15 }));

    expect(r.placements.length).toBeGreaterThan(0);
    expect(r.placements.every((p) => p.slotStart === 10)).toBe(true);
  });

  it('後からバイトの日にすると、16-19 のタスクを別の空き枠へ移して知らせる', () => {
    const t = task({ name: '夕方の作業', timePref: 'evening' });
    const c = ctx();
    const first = buildSchedule([t], [], c);
    const before = first.placements[0];
    expect(before.slotStart).toBe(16);

    const c2 = ctx({ overrides: { [before.date]: true } });
    const r = relocateInvalid([t], first.placements, c2);

    expect(r.moved).toHaveLength(1);
    expect(r.moved[0].from).toEqual({ date: before.date, slotStart: 16 });
    expect(r.placements.some((p) => p.date === before.date && p.slotStart === 16)).toBe(false);
    expect(totalHours(r.placements, t.id)).toBe(3);
  });

  it('固定したブロックでも、バイトの日で使えなくなれば移される', () => {
    const t = task({ name: '固定' });
    const pinned: Placement = { id: 'p1', taskId: t.id, date: TODAY, slotStart: 16, hours: 3, pinned: true };
    const r = relocateInvalid([t], [pinned], ctx({ overrides: { [TODAY]: true } }));

    expect(r.moved).toHaveLength(1);
    expect(r.placements.every((p) => !(p.date === TODAY && p.slotStart === 16))).toBe(true);
  });

  it('バイトの日の 16-19 にはドラッグ＆ドロップでも入れられない', () => {
    const t = task({ name: '動かす' });
    const p: Placement = { id: 'p1', taskId: t.id, date: TODAY, slotStart: 10, hours: 3, pinned: false };
    const c = ctx({ overrides: { [TODAY]: true } });

    const check = canMoveTo([p], 'p1', TODAY, 16, c);
    expect(check.ok).toBe(false);
    const res = movePlacement([p], 'p1', TODAY, 16, c);
    expect(res.ok).toBe(false);
  });
});

describe('自動スケジュールのルール', () => {
  it('ルール1: 締め切りが近いものから先に配置する', () => {
    const later = task({ name: '後', deadline: addDays(TODAY, 10) });
    const sooner = task({ name: '先', deadline: addDays(TODAY, 2) });
    const soonest = task({ name: '最初', deadline: addDays(TODAY, 1) });
    const r = buildSchedule([later, sooner, soonest], [], ctx({ days: 1 }));

    // 1日だけ・空きを1枠残す → 置けるのは2つ。締め切りが近い2つが入る
    const ids = r.placements.map((p) => p.taskId);
    expect(ids).toHaveLength(2);
    expect(ids).toContain(soonest.id);
    expect(ids).toContain(sooner.id);
    expect(r.unscheduled).toEqual([expect.objectContaining({ taskId: later.id, reason: 'capacity' })]);
  });

  it('ルール1: 締め切りが同じなら優先度が高いものを先に配置する', () => {
    const low = task({ name: '低', priority: 'low' });
    const high = task({ name: '高', priority: 'high' });
    const mid = task({ name: '中', priority: 'medium' });
    const r = buildSchedule([low, high, mid], [], ctx({ days: 1 }));

    const ids = r.placements.map((p) => p.taskId);
    expect(ids).toContain(high.id);
    expect(ids).toContain(mid.id);
    expect(ids).not.toContain(low.id);
    expect(r.unscheduled).toEqual([expect.objectContaining({ taskId: low.id, reason: 'capacity' })]);
  });

  it('ルール2: 締め切りのあるタスクは締め切り日までに配置する', () => {
    const deadline = addDays(TODAY, 3);
    const tasks = [
      ...manyTasks(10, { priority: 'high' }), // 締め切りなし・優先度高
      task({ name: '締め切りあり', hours: 6, deadline, priority: 'low' }),
    ];
    const r = buildSchedule(tasks, [], ctx());
    const target = tasks[tasks.length - 1];
    const own = r.placements.filter((p) => p.taskId === target.id);

    expect(totalHours(own, target.id)).toBe(6);
    expect(own.every((p) => p.date <= deadline)).toBe(true);
  });

  it('ルール3: 希望の時間帯の枠に入れる', () => {
    const m = task({ name: '午前', timePref: 'morning' });
    const a = task({ name: '午後', timePref: 'afternoon' });
    const e = task({ name: '夕方', timePref: 'evening' });
    const r = buildSchedule([m, a, e], [], ctx());
    const slotOf = (t: Task) => r.placements.find((p) => p.taskId === t.id)?.slotStart;

    expect(slotOf(m)).toBe(10);
    expect(slotOf(a)).toBe(13);
    expect(slotOf(e)).toBe(16);
  });

  it('ルール4: 長いタスクは複数の日に分散させる', () => {
    const t = task({ name: '長い', hours: 12 });
    const r = buildSchedule([t], [], ctx());
    const dates = r.placements.map((p) => p.date);

    expect(r.placements).toHaveLength(4);
    expect(new Set(dates).size).toBe(4);
  });

  it('3時間を超えるタスクは複数の枠に分け、端数は短いブロックになる', () => {
    const t = task({ name: '4時間', hours: 4 });
    const r = buildSchedule([t], [], ctx());
    expect(r.placements.map((p) => p.hours).sort()).toEqual([1, 3]);
  });

  it('ルール5: どの日も最低1枠は空きが残る（締め切りなしのタスクだけのとき）', () => {
    const r = buildSchedule(manyTasks(60), [], ctx());
    for (const d of dateRange(TODAY, 14)) {
      const used = r.placements.filter((p) => p.date === d).length;
      expect(used).toBeLessThanOrEqual(2);
    }
    expect(r.unscheduled.length).toBeGreaterThan(0);
  });

  it('ルール5: 締め切りに間に合わないときだけ、空き枠も使い、そのことを返す', () => {
    const t = task({ name: '今日中', hours: 9, deadline: TODAY });
    const r = buildSchedule([t], [], ctx());

    expect(totalHours(r.placements, t.id)).toBe(9);
    expect(r.unscheduled).toEqual([]);
    expect(r.reserveUsed).toEqual([expect.objectContaining({ taskId: t.id, date: TODAY })]);
  });

  it('ルール6: 曜日ごとに「使わない」と指定した枠には入れない', () => {
    // 毎週月曜（今日）の 10-13 は授業
    const c = ctx({}, { blockedSlots: { '1': [10] } });
    const r = buildSchedule(manyTasks(40, { timePref: 'morning' }), [], c);
    const mondays = r.placements.filter((p) => weekdayOf(p.date) === 1);

    expect(mondays.length).toBeGreaterThan(0);
    expect(mondays.every((p) => p.slotStart !== 10)).toBe(true);
  });

  it('ルール7: 締め切りに間に合わないタスクを返す', () => {
    const t = task({ name: '無理', hours: 30, deadline: addDays(TODAY, 1) });
    const r = buildSchedule([t], [], ctx());

    expect(totalHours(r.placements, t.id)).toBe(18); // 2日 × 3枠
    expect(r.unscheduled).toEqual([
      expect.objectContaining({ taskId: t.id, reason: 'deadline', missingHours: 12 }),
    ]);
  });

  it('ルール7: 締め切りが過ぎているタスクは overdue として返す', () => {
    const t = task({ name: '過ぎた', deadline: addDays(TODAY, -1) });
    const r = buildSchedule([t], [], ctx());
    expect(r.placements).toEqual([]);
    expect(r.unscheduled).toEqual([expect.objectContaining({ reason: 'overdue' })]);
  });

  it('今日のすでに始まった枠には入れない', () => {
    const r = buildSchedule([task({ name: 'x', hours: 3, deadline: TODAY })], [], ctx({ clock: { today: TODAY, hour: 14 } }));
    expect(r.placements.every((p) => p.slotStart === 16)).toBe(true);
  });

  it('完了したタスクは配置しない', () => {
    const r = buildSchedule([task({ name: '済', done: true })], [], ctx());
    expect(r.placements).toEqual([]);
  });
});

describe('締め切りまで散らす', () => {
  const datesOf = (ps: Placement[], id: string) =>
    ps
      .filter((p) => p.taskId === id)
      .map((p) => p.date)
      .sort();

  it('締め切りのないタスクは2週間全体に散らす（今日から詰めない）', () => {
    const t = task({ name: '6時間', hours: 6 });
    const r = buildSchedule([t], [], ctx());
    expect(datesOf(r.placements, t.id)).toEqual([TODAY, addDays(TODAY, 7)]);
  });

  it('合計時間＋1日あたりの時間：締め切りまでの間に等間隔で置く', () => {
    const deadline = addDays(TODAY, 9); // 今日を含めて10日
    const t = task({ name: 'レポート', hours: 6, dailyHours: 2, deadline });
    const r = buildSchedule([t], [], ctx());
    const own = r.placements.filter((p) => p.taskId === t.id);

    expect(own.map((p) => p.hours)).toEqual([2, 2, 2]);
    expect(datesOf(r.placements, t.id)).toEqual([TODAY, addDays(TODAY, 3), addDays(TODAY, 6)]);
    expect(own.every((p) => p.date <= deadline)).toBe(true);
  });

  it('タスクが少なくても3日目までに固まらない', () => {
    const tasks = [
      task({ name: 'A', hours: 6, deadline: addDays(TODAY, 13) }),
      task({ name: 'B', hours: 6, deadline: addDays(TODAY, 13) }),
      task({ name: 'C', hours: 6, deadline: addDays(TODAY, 13) }),
    ];
    const r = buildSchedule(tasks, [], ctx());
    const dates = new Set(r.placements.map((p) => p.date));
    expect([...dates].some((d) => d > addDays(TODAY, 2))).toBe(true);
    expect(dates.size).toBeGreaterThanOrEqual(5);
  });

  it('1日あたりの時間を超えて同じ日に入れない（入りきらなければ警告）', () => {
    const t = task({ name: '上限', hours: 12, dailyHours: 3, deadline: addDays(TODAY, 1) });
    const r = buildSchedule([t], [], ctx());
    for (const d of [TODAY, addDays(TODAY, 1)]) {
      expect(totalHours(r.placements.filter((p) => p.date === d), t.id)).toBeLessThanOrEqual(3);
    }
    expect(r.unscheduled).toEqual([expect.objectContaining({ taskId: t.id, reason: 'deadline', missingHours: 6 })]);
  });
});

describe('毎日のタスク', () => {
  it('締め切り日まで毎日、指定した時間ずつ入れる', () => {
    const deadline = addDays(TODAY, 4);
    const t = task({ name: '試験勉強', mode: 'daily', dailyHours: 2, deadline });
    const r = buildSchedule([t], [], ctx());
    const own = r.placements.filter((p) => p.taskId === t.id);

    expect(own.map((p) => p.date).sort()).toEqual(dateRange(TODAY, 5));
    expect(own.every((p) => p.hours === 2)).toBe(true);
    expect(r.unscheduled).toEqual([]);
  });

  it('締め切りがなければ2週間ずっと入れる', () => {
    const t = task({ name: '筋トレ', mode: 'daily', dailyHours: 1 });
    const r = buildSchedule([t], [], ctx());
    expect(r.placements.map((p) => p.date).sort()).toEqual(dateRange(TODAY, 14));
  });

  it('1日に3時間を超えるときは、同じ日の2つの枠に分ける', () => {
    const t = task({ name: '4時間', mode: 'daily', dailyHours: 4, deadline: addDays(TODAY, 2) });
    const r = buildSchedule([t], [], ctx());
    for (const d of dateRange(TODAY, 3)) {
      const day = r.placements.filter((p) => p.date === d);
      expect(day).toHaveLength(2);
      expect(totalHours(day, t.id)).toBe(4);
    }
  });

  it('バイトの日でも 17:00 以降の枠には入れない', () => {
    const days = dateRange(TODAY, 14);
    const overrides = Object.fromEntries(days.map((d) => [d, true]));
    const t = task({ name: '夕方に毎日', mode: 'daily', dailyHours: 3, timePref: 'evening' });
    const r = buildSchedule([t], [], ctx({ overrides }));
    expect(r.placements.length).toBeGreaterThan(0);
    expect(r.placements.every((p) => p.slotStart !== 16)).toBe(true);
  });

  it('後からバイトの日にすると、同じ日の別の枠へ移す', () => {
    const t = task({ name: '毎日', mode: 'daily', dailyHours: 3, timePref: 'evening', deadline: addDays(TODAY, 2) });
    const first = buildSchedule([t], [], ctx());
    expect(first.placements.find((p) => p.date === TODAY)?.slotStart).toBe(16);

    const r = relocateInvalid([t], first.placements, ctx({ overrides: { [TODAY]: true } }));
    expect(r.moved).toHaveLength(1);
    expect(r.moved[0].to.every((x) => x.date === TODAY && x.slotStart !== 16)).toBe(true);
    expect(r.failed).toEqual([]);
  });
});

describe('1時間枠（アプリの初期設定）', () => {
  const ctx1 = (partial: Partial<ScheduleContext> = {}, settings: Partial<Settings> = {}) =>
    ctx(partial, { slotLength: 1, ...settings });
  const startsOn = (ps: Placement[], date: string, id: string) =>
    ps
      .filter((p) => p.date === date && p.taskId === id)
      .map((p) => p.slotStart)
      .sort((a, b) => a - b);

  it('バイトの日は 17-18・18-19 に入らず、16-17 までは使える', () => {
    const days = dateRange(TODAY, 14);
    const overrides = Object.fromEntries(days.map((d) => [d, true]));
    const r = buildSchedule(manyTasks(30, { timePref: 'evening' }), [], ctx1({ overrides }));

    expect(r.placements.length).toBeGreaterThan(0);
    expect(r.placements.every((p) => p.slotStart !== 17 && p.slotStart !== 18)).toBe(true);
    expect(r.placements.some((p) => p.slotStart === 16)).toBe(true);
  });

  it('バイトの日の 17-18 にはドラッグ＆ドロップでも入れられない', () => {
    const p: Placement = { id: 'p1', taskId: 'x', date: TODAY, slotStart: 10, hours: 1, pinned: false };
    const c = ctx1({ overrides: { [TODAY]: true } });
    expect(canMoveTo([p], 'p1', TODAY, 17, c).ok).toBe(false);
    expect(canMoveTo([p], 'p1', TODAY, 16, c).ok).toBe(true);
  });

  it('3時間のタスクは、同じ日の続いた3つの枠にまとめる', () => {
    const t = task({ name: '3時間', hours: 3 });
    const r = buildSchedule([t], [], ctx1());
    expect(r.placements).toHaveLength(3);
    expect(startsOn(r.placements, TODAY, t.id)).toEqual([10, 11, 12]);
  });

  it('夕方希望なら 16-17・17-18・18-19 にまとめる', () => {
    const t = task({ name: '夕方', hours: 3, timePref: 'evening' });
    const r = buildSchedule([t], [], ctx1());
    expect(startsOn(r.placements, TODAY, t.id)).toEqual([16, 17, 18]);
  });

  it('毎日2時間のタスクは、毎日続いた2つの枠に入れる', () => {
    const t = task({ name: '毎日', mode: 'daily', dailyHours: 2, deadline: addDays(TODAY, 3) });
    const r = buildSchedule([t], [], ctx1());
    for (const d of dateRange(TODAY, 4)) {
      const s = startsOn(r.placements, d, t.id);
      expect(s).toHaveLength(2);
      expect(s[1] - s[0]).toBe(1);
    }
  });

  it('合計6時間・1日2時間・締め切り10日後 → 3日に2時間ずつ散らす', () => {
    const t = task({ name: 'レポート', hours: 6, dailyHours: 2, deadline: addDays(TODAY, 9) });
    const r = buildSchedule([t], [], ctx1());
    const dates = [...new Set(r.placements.map((p) => p.date))].sort();
    expect(dates).toEqual([TODAY, addDays(TODAY, 3), addDays(TODAY, 6)]);
    for (const d of dates) expect(startsOn(r.placements, d, t.id)).toHaveLength(2);
  });

  it('どの日も1枠は空きが残る', () => {
    const r = buildSchedule(manyTasks(80), [], ctx1());
    for (const d of dateRange(TODAY, 14)) {
      expect(r.placements.filter((p) => p.date === d).length).toBeLessThanOrEqual(8);
    }
  });

  it('後からバイトの日にすると、17-18・18-19 の分を別の枠へ移す', () => {
    const t = task({ name: '夕方', hours: 3, timePref: 'evening' });
    const first = buildSchedule([t], [], ctx1());
    const r = relocateInvalid([t], first.placements, ctx1({ overrides: { [TODAY]: true } }));

    expect(r.moved).toHaveLength(2);
    expect(r.placements.some((p) => p.date === TODAY && (p.slotStart === 17 || p.slotStart === 18))).toBe(false);
    expect(totalHours(r.placements, t.id)).toBe(3);
  });
});

describe('固定（ドラッグ＆ドロップ）', () => {
  it('手動で動かしたブロックは固定になり、作り直しても動かない', () => {
    const t = task({ name: '動かした', hours: 3 });
    const c = ctx();
    const first = buildSchedule([t], [], c);
    const target = addDays(TODAY, 5);
    const moved = movePlacement(first.placements, first.placements[0].id, target, 13, c);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.placements[0].pinned).toBe(true);

    const again = buildSchedule([t], moved.placements, c);
    expect(again.placements).toHaveLength(1);
    expect(again.placements[0]).toMatchObject({ date: target, slotStart: 13, pinned: true });
  });

  it('ほかのタスクが入っている枠には動かせない', () => {
    const a: Placement = { id: 'a', taskId: 'x', date: TODAY, slotStart: 10, hours: 3, pinned: false };
    const b: Placement = { id: 'b', taskId: 'y', date: TODAY, slotStart: 13, hours: 3, pinned: false };
    expect(canMoveTo([a, b], 'a', TODAY, 13, ctx()).ok).toBe(false);
  });

  it('短い枠に長いブロックは動かせない', () => {
    const c = ctx({}, { dayStart: 9, dayEnd: 20 });
    const a: Placement = { id: 'a', taskId: 'x', date: TODAY, slotStart: 9, hours: 3, pinned: false };
    expect(canMoveTo([a], 'a', TODAY, 18, c).ok).toBe(false);
  });

  it('固定ブロックの時間は残り時間から差し引かれる', () => {
    const t = task({ name: '一部固定', hours: 6 });
    const pinned: Placement = { id: 'p', taskId: t.id, date: addDays(TODAY, 3), slotStart: 10, hours: 3, pinned: true };
    const r = buildSchedule([t], [pinned], ctx());
    expect(totalHours(r.placements, t.id)).toBe(6);
    expect(r.placements.filter((p) => p.taskId === t.id)).toHaveLength(2);
  });
});
