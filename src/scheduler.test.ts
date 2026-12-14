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

// 2026-12-14 は月曜日。初期設定は 10:00〜19:00 の1時間枠（9枠）
const TODAY = '2026-12-14';
const LAST = addDays(TODAY, 13);

let seq = 0;
function task(partial: Partial<Task> & { name: string }): Task {
  seq += 1;
  return {
    id: `t${seq}`,
    dailyHours: 1,
    deadline: null,
    priority: 'medium',
    timePref: 'any',
    memo: '',
    done: false,
    createdAt: seq,
    ...partial,
  };
}

function ctx(partial: Partial<ScheduleContext> = {}, settings: Partial<Settings> = {}): ScheduleContext {
  return {
    settings: { ...DEFAULT_SETTINGS, ...settings },
    overrides: {},
    clock: { today: TODAY, hour: 0 },
    ...partial,
  };
}

const allWorkDays = () => Object.fromEntries(dateRange(TODAY, 14).map((d) => [d, true]));

function manyTasks(n: number, extra: Partial<Task> = {}): Task[] {
  return Array.from({ length: n }, (_, i) => task({ name: `タスク${i}`, ...extra }));
}

const own = (ps: Placement[], id: string) => ps.filter((p) => p.taskId === id);
const hoursOf = (ps: Placement[]) => ps.reduce((s, p) => s + p.hours, 0);
const startsOn = (ps: Placement[], date: string, id: string) =>
  ps
    .filter((p) => p.date === date && p.taskId === id)
    .map((p) => p.slotStart)
    .sort((a, b) => a - b);

describe('時間枠', () => {
  it('初期設定は 10:00〜19:00 を1時間ごとに分けた9枠', () => {
    const slots = getSlots(DEFAULT_SETTINGS);
    expect(slots).toHaveLength(9);
    expect(slots[0]).toEqual({ start: 10, end: 11 });
    expect(slots[8]).toEqual({ start: 18, end: 19 });
  });

  it('活動時間を変えると枠も変わる', () => {
    const slots = getSlots({ ...DEFAULT_SETTINGS, dayStart: 9, dayEnd: 21 });
    expect(slots).toHaveLength(12);
    expect(slots[11]).toEqual({ start: 20, end: 21 });
  });
});

describe('毎日入れる', () => {
  it('締め切り日まで毎日、1日あたりの時間ずつ入れる', () => {
    const deadline = addDays(TODAY, 4);
    const t = task({ name: '試験勉強', dailyHours: 2, deadline });
    const r = buildSchedule([t], [], ctx());

    expect([...new Set(own(r.placements, t.id).map((p) => p.date))].sort()).toEqual(dateRange(TODAY, 5));
    for (const d of dateRange(TODAY, 5)) expect(startsOn(r.placements, d, t.id)).toHaveLength(2);
    expect(r.unscheduled).toEqual([]);
  });

  it('締め切りがなければ、表示している2週間すべての日に入れる（上限なし・警告なし）', () => {
    const t = task({ name: '筋トレ', dailyHours: 1 });
    const r = buildSchedule([t], [], ctx());
    expect(r.placements.map((p) => p.date).sort()).toEqual(dateRange(TODAY, 14));
    expect(r.unscheduled).toEqual([]);
  });

  it('同じ日の分は続いた枠にまとめる', () => {
    const t = task({ name: '3時間', dailyHours: 3, deadline: TODAY });
    const r = buildSchedule([t], [], ctx());
    expect(startsOn(r.placements, TODAY, t.id)).toEqual([10, 11, 12]);
  });

  it('30分のタスクも1枠（1時間）を使う', () => {
    const t = task({ name: '30分', dailyHours: 0.5, deadline: TODAY });
    const r = buildSchedule([t], [], ctx());
    expect(r.placements).toEqual([expect.objectContaining({ slotStart: 10, hours: 0.5 })]);
  });

  it('完了したタスクは入れない', () => {
    const r = buildSchedule([task({ name: '済', done: true })], [], ctx());
    expect(r.placements).toEqual([]);
  });

  it('今日のすでに始まった枠には入れない', () => {
    const t = task({ name: '午後', dailyHours: 2, deadline: TODAY });
    const r = buildSchedule([t], [], ctx({ clock: { today: TODAY, hour: 14.5 } }));
    expect(startsOn(r.placements, TODAY, t.id)).toEqual([15, 16]);
  });
});

describe('バイトの日（17:00 以降の枠に入らない）', () => {
  it('日付で指定したバイトの日には 17-18・18-19 に入らず、16-17 までは使う', () => {
    const r = buildSchedule(manyTasks(10, { timePref: 'evening' }), [], ctx({ overrides: allWorkDays() }));

    expect(r.placements.length).toBeGreaterThan(0);
    expect(r.placements.every((p) => p.slotStart !== 17 && p.slotStart !== 18)).toBe(true);
    expect(r.placements.some((p) => p.slotStart === 16)).toBe(true);
  });

  it('締め切りが迫っていて空き枠を使うときでも、17:00 以降には入らない', () => {
    const t = task({ name: '今日締め切り', dailyHours: 9, deadline: TODAY, priority: 'high' });
    const r = buildSchedule([t], [], ctx({ overrides: { [TODAY]: true } }));

    expect(r.placements.every((p) => p.slotStart < 17)).toBe(true);
    expect(hoursOf(r.placements)).toBe(7); // 10〜17 の7枠だけ
    expect(r.unscheduled).toEqual([
      expect.objectContaining({ taskId: t.id, reason: 'deadline', missingHours: 2, missingDays: 1 }),
    ]);
  });

  it('曜日で指定したバイト（毎週月・水）でも 17:00 以降には入らない', () => {
    const r = buildSchedule(manyTasks(10, { dailyHours: 1 }), [], ctx({}, { workWeekdays: [1, 3] }));
    const workDay = r.placements.filter((p) => [1, 3].includes(weekdayOf(p.date)));

    expect(workDay.length).toBeGreaterThan(0);
    expect(workDay.every((p) => p.slotStart < 17)).toBe(true);
  });

  it('日付ごとの設定は曜日の設定より優先される', () => {
    const s = { ...DEFAULT_SETTINGS, workWeekdays: [1] };
    expect(isWorkDay(TODAY, s, {})).toBe(true);
    expect(isWorkDay(TODAY, s, { [TODAY]: false })).toBe(false);
  });

  it('「17:00」を 15:00 に変えると、15:00 以降の枠も使えなくなる', () => {
    const r = buildSchedule(manyTasks(10), [], ctx({ overrides: allWorkDays() }, { workCutoff: 15 }));
    expect(r.placements.length).toBeGreaterThan(0);
    expect(r.placements.every((p) => p.slotStart < 15)).toBe(true);
  });

  it('後からバイトの日にすると、17:00 以降の分を同じ日の別の枠へ移して知らせる', () => {
    const t = task({ name: '夕方', dailyHours: 3, timePref: 'evening', deadline: addDays(TODAY, 2) });
    const first = buildSchedule([t], [], ctx());
    expect(startsOn(first.placements, TODAY, t.id)).toEqual([16, 17, 18]);

    const r = relocateInvalid([t], first.placements, ctx({ overrides: { [TODAY]: true } }));
    expect(r.moved).toHaveLength(2);
    expect(r.moved.every((m) => m.to.every((x) => x.date === TODAY && x.slotStart < 17))).toBe(true);
    expect(startsOn(r.placements, TODAY, t.id)).toEqual([14, 15, 16]); // 続いた枠のまま
    expect(r.failed).toEqual([]);
  });

  it('固定したブロックでも、バイトの日で使えなくなれば移される', () => {
    const t = task({ name: '固定' });
    const pinned: Placement = { id: 'p1', taskId: t.id, date: TODAY, slotStart: 18, hours: 1, pinned: true };
    const r = relocateInvalid([t], [pinned], ctx({ overrides: { [TODAY]: true } }));

    expect(r.moved).toHaveLength(1);
    expect(r.placements.every((p) => p.slotStart < 17)).toBe(true);
  });

  it('バイトの日の 17-18 にはドラッグ＆ドロップでも入れられない', () => {
    const p: Placement = { id: 'p1', taskId: 'x', date: TODAY, slotStart: 10, hours: 1, pinned: false };
    const c = ctx({ overrides: { [TODAY]: true } });
    expect(canMoveTo([p], 'p1', TODAY, 17, c).ok).toBe(false);
    expect(movePlacement([p], 'p1', TODAY, 18, c).ok).toBe(false);
    expect(canMoveTo([p], 'p1', TODAY, 16, c).ok).toBe(true);
  });
});

describe('自動スケジュールのルール', () => {
  it('ルール1: 締め切りが近いものから先に枠を取る', () => {
    const later = task({ name: '後', dailyHours: 4, deadline: addDays(TODAY, 20) });
    const sooner = task({ name: '先', dailyHours: 4, deadline: addDays(TODAY, 20 - 1) });
    const soonest = task({ name: '最初', dailyHours: 4, deadline: addDays(TODAY, 15) });
    const r = buildSchedule([later, sooner, soonest], [], ctx({ days: 1 }));

    // 9枠のうち1枠は空ける → 8枠。4時間×2つで埋まり、最後の1つは入らない
    expect(hoursOf(own(r.placements, soonest.id))).toBe(4);
    expect(hoursOf(own(r.placements, sooner.id))).toBe(4);
    expect(own(r.placements, later.id)).toEqual([]);
    expect(r.unscheduled).toEqual([expect.objectContaining({ taskId: later.id, reason: 'capacity' })]);
  });

  it('ルール1: 締め切りが同じなら優先度が高いものから', () => {
    const low = task({ name: '低', dailyHours: 4, priority: 'low' });
    const high = task({ name: '高', dailyHours: 4, priority: 'high' });
    const mid = task({ name: '中', dailyHours: 4, priority: 'medium' });
    const r = buildSchedule([low, high, mid], [], ctx({ days: 1 }));

    expect(hoursOf(own(r.placements, high.id))).toBe(4);
    expect(hoursOf(own(r.placements, mid.id))).toBe(4);
    expect(own(r.placements, low.id)).toEqual([]);
  });

  it('ルール2: 締め切り日より後には入れない', () => {
    const deadline = addDays(TODAY, 3);
    const t = task({ name: '〆あり', dailyHours: 2, deadline });
    const r = buildSchedule([t], [], ctx());
    expect(own(r.placements, t.id).every((p) => p.date <= deadline)).toBe(true);
    expect(own(r.placements, t.id).some((p) => p.date === deadline)).toBe(true);
  });

  it('ルール3: 希望の時間帯の枠に入れる', () => {
    const m = task({ name: '午前', timePref: 'morning', deadline: TODAY });
    const a = task({ name: '午後', timePref: 'afternoon', deadline: TODAY });
    const e = task({ name: '夕方', timePref: 'evening', deadline: TODAY });
    const r = buildSchedule([m, a, e], [], ctx());

    expect(startsOn(r.placements, TODAY, m.id)).toEqual([10]);
    expect(startsOn(r.placements, TODAY, a.id)).toEqual([12]);
    expect(startsOn(r.placements, TODAY, e.id)).toEqual([16]);
  });

  it('ルール5: どの日も最低1枠は空きが残る（締め切りなしのタスクだけのとき）', () => {
    const r = buildSchedule(manyTasks(6, { dailyHours: 2 }), [], ctx());
    for (const d of dateRange(TODAY, 14)) {
      expect(r.placements.filter((p) => p.date === d).length).toBeLessThanOrEqual(8);
    }
    expect(r.unscheduled.length).toBeGreaterThan(0);
  });

  it('ルール5: 締め切りに間に合わないときだけ空き枠も使い、そのことを返す', () => {
    const t = task({ name: '今日中', dailyHours: 9, deadline: TODAY });
    const r = buildSchedule([t], [], ctx());

    expect(hoursOf(r.placements)).toBe(9);
    expect(r.unscheduled).toEqual([]);
    expect(r.reserveUsed).toEqual([expect.objectContaining({ taskId: t.id, date: TODAY })]);
  });

  it('ルール6: 曜日ごとに「使わない」と指定した枠には入れない', () => {
    const c = ctx({}, { blockedSlots: { '1': [10, 11, 12] } }); // 毎週月曜の午前は授業
    const r = buildSchedule(manyTasks(5, { timePref: 'morning' }), [], c);
    const mondays = r.placements.filter((p) => weekdayOf(p.date) === 1);

    expect(mondays.length).toBeGreaterThan(0);
    expect(mondays.every((p) => p.slotStart >= 13)).toBe(true);
  });

  it('ルール7: 入りきらない日があれば、時間と日数を返す', () => {
    const t = task({ name: '無理', dailyHours: 12, deadline: addDays(TODAY, 1) });
    const r = buildSchedule([t], [], ctx());

    expect(hoursOf(r.placements)).toBe(18); // 2日 × 9枠
    expect(r.unscheduled).toEqual([
      expect.objectContaining({ taskId: t.id, reason: 'deadline', missingHours: 6, missingDays: 2 }),
    ]);
  });

  it('ルール7: 締め切りが過ぎているタスクは overdue として返す', () => {
    const r = buildSchedule([task({ name: '過ぎた', deadline: addDays(TODAY, -1) })], [], ctx());
    expect(r.placements).toEqual([]);
    expect(r.unscheduled).toEqual([expect.objectContaining({ reason: 'overdue' })]);
  });

  it('締め切りが2週間より先のタスクは、2週間の最後の日まで入れる', () => {
    const t = task({ name: '長期', deadline: addDays(TODAY, 30) });
    const r = buildSchedule([t], [], ctx());
    expect(own(r.placements, t.id).map((p) => p.date).sort()).toEqual(dateRange(TODAY, 14));
    expect(own(r.placements, t.id).some((p) => p.date === LAST)).toBe(true);
  });
});

describe('固定（ドラッグ＆ドロップ）', () => {
  it('手動で動かしたブロックは固定になり、作り直しても動かない', () => {
    const t = task({ name: '動かした', deadline: TODAY });
    const c = ctx();
    const first = buildSchedule([t], [], c);
    const moved = movePlacement(first.placements, first.placements[0].id, TODAY, 15, c);
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.placements[0].pinned).toBe(true);

    const again = buildSchedule([t], moved.placements, c);
    expect(again.placements).toHaveLength(1);
    expect(again.placements[0]).toMatchObject({ date: TODAY, slotStart: 15, pinned: true });
  });

  it('固定したブロックは、その日の分として数える', () => {
    const day = addDays(TODAY, 3);
    const t = task({ name: '一部固定', dailyHours: 2, deadline: day });
    const pinned: Placement = { id: 'p', taskId: t.id, date: day, slotStart: 15, hours: 1, pinned: true };
    const r = buildSchedule([t], [pinned], ctx());
    expect(hoursOf(own(r.placements, t.id).filter((p) => p.date === day))).toBe(2);
  });

  it('ほかのタスクが入っている枠には動かせない', () => {
    const a: Placement = { id: 'a', taskId: 'x', date: TODAY, slotStart: 10, hours: 1, pinned: false };
    const b: Placement = { id: 'b', taskId: 'y', date: TODAY, slotStart: 11, hours: 1, pinned: false };
    expect(canMoveTo([a, b], 'a', TODAY, 11, ctx()).ok).toBe(false);
  });

  it('すでに始まった枠には動かせない', () => {
    const a: Placement = { id: 'a', taskId: 'x', date: TODAY, slotStart: 16, hours: 1, pinned: false };
    expect(canMoveTo([a], 'a', TODAY, 12, ctx({ clock: { today: TODAY, hour: 13 } })).ok).toBe(false);
  });
});
