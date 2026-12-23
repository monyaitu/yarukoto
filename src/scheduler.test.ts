import { describe, expect, it } from 'vitest';
import { addDays, dateRange, weekdayOf } from './dateUtils';
import {
  buildSchedule,
  canMoveTo,
  movePlacement,
  relocateInvalid,
  type ScheduleContext,
} from './scheduler';
import { getSlots, isWorkDay, occursOn } from './slots';
import { normalizeSettings } from './normalize';
import { DEFAULT_SETTINGS, type Placement, type RecurringEvent, type Settings, type Task } from './types';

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
    timeStrict: false,
    memo: '',
    done: false,
    createdAt: seq,
    ...partial,
  };
}

function ctx(partial: Partial<ScheduleContext> = {}, settings: Partial<Settings> = {}): ScheduleContext {
  return {
    // 昼休み以外のルールのテストでは、昼休みなしで数える（昼休みは専用のテストで確かめる）
    settings: { ...DEFAULT_SETTINGS, lunchStart: null, ...settings },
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

describe('枠が足りないときの間引き', () => {
  const days14 = dateRange(TODAY, 14);
  const daysWith = (ps: Placement[], id: string) => new Set(own(ps, id).map((p) => p.date)).size;

  it('枠が足りていれば、全部毎日入れる（間引かない）', () => {
    const h = task({ name: '高', dailyHours: 2, priority: 'high' });
    const l = task({ name: '低', dailyHours: 2, priority: 'low' });
    const r = buildSchedule([h, l], [], ctx());
    expect(r.thinned).toEqual([]);
    expect(daysWith(r.placements, l.id)).toBe(14);
  });

  it('混んでいる日だけ重要度が低いタスクを休みにし、空いている日は毎日入れる', () => {
    // 火曜だけバイト（17時まで → 7枠、1枠空けて6枠）。ほかの日は8枠使える
    // 高4 + 低4 = 8 時間 → 火曜以外は両方入る、火曜は低を休みにする
    const h = task({ name: '高', dailyHours: 4, priority: 'high' });
    const l = task({ name: '低', dailyHours: 4, priority: 'low' });
    const r = buildSchedule([h, l], [], ctx({}, { workWeekdays: [2] }));

    const tuesdays = days14.filter((d) => weekdayOf(d) === 2);
    const others = days14.filter((d) => weekdayOf(d) !== 2);
    for (const d of others) expect(hoursOf(own(r.placements, l.id).filter((p) => p.date === d))).toBe(4);
    for (const d of tuesdays) expect(own(r.placements, l.id).filter((p) => p.date === d)).toEqual([]);
    expect(daysWith(r.placements, h.id)).toBe(14);
    expect(r.thinned).toEqual([{ taskId: l.id, taskName: '低', skippedDays: tuesdays.length }]);
    expect(r.unscheduled).toEqual([]);
  });

  it('毎日混んでいるなら、重要度が低いほうから減らし、一番重要なタスクは毎日のまま', () => {
    // 1日8枠使える。高4 + 中4 + 低4 = 12 時間で入りきらない
    const h = task({ name: '高', dailyHours: 4, priority: 'high' });
    const m = task({ name: '中', dailyHours: 4, priority: 'medium' });
    const l = task({ name: '低', dailyHours: 4, priority: 'low' });
    const r = buildSchedule([h, m, l], [], ctx());

    expect(r.unscheduled).toEqual([]);
    expect(daysWith(r.placements, h.id)).toBe(14);
    expect(r.thinned.find((x) => x.taskId === h.id)).toBeUndefined();
    expect(r.thinned.find((x) => x.taskId === l.id)?.skippedDays).toBeGreaterThan(0);
    for (const d of days14) expect(hoursOf(r.placements.filter((p) => p.date === d))).toBeLessThanOrEqual(8);
  });

  it('低いほうを1日おきにすれば足りるなら、それ以上は減らさない', () => {
    const h = task({ name: '高', dailyHours: 4, priority: 'high' });
    const l1 = task({ name: '低1', dailyHours: 4, priority: 'low' });
    const l2 = task({ name: '低2', dailyHours: 4, priority: 'low' });
    const r = buildSchedule([h, l1, l2], [], ctx());
    expect(r.unscheduled).toEqual([]);
    expect(r.thinned.map((x) => x.skippedDays)).toEqual([7, 7]);
    // 2つの「1日おき」は別の日に入る（毎日どちらか1つ）
    for (const d of days14) {
      const n = [l1, l2].filter((t) => own(r.placements, t.id).some((p) => p.date === d)).length;
      expect(n).toBe(1);
    }
  });

  it('重要度が全部同じなら間引かない（入らない分は警告）', () => {
    const ts = manyTasks(3, { dailyHours: 4 });
    const r = buildSchedule(ts, [], ctx());
    expect(r.thinned).toEqual([]);
    expect(r.unscheduled.length).toBeGreaterThan(0);
  });
});

describe('定期の予定', () => {
  // TODAY(2026-12-14) は月曜
  const ev = (partial: Partial<RecurringEvent>): RecurringEvent => ({
    id: 'e1',
    name: '授業',
    weekdays: [2], // 火
    start: 13,
    end: 15,
    intervalWeeks: 1,
    startDate: TODAY,
    endDate: null,
    ...partial,
  });

  it('毎週：選んだ曜日だけに入る', () => {
    const e = ev({});
    expect(occursOn(e, addDays(TODAY, 1))).toBe(true); // 火
    expect(occursOn(e, addDays(TODAY, 8))).toBe(true); // 次の火
    expect(occursOn(e, addDays(TODAY, 2))).toBe(false); // 水
  });

  it('隔週：始まる日の週から1週おき', () => {
    const e = ev({ intervalWeeks: 2 });
    expect(occursOn(e, addDays(TODAY, 1))).toBe(true);
    expect(occursOn(e, addDays(TODAY, 8))).toBe(false);
    expect(occursOn(e, addDays(TODAY, 15))).toBe(true);
  });

  it('始まる日より前・終わる日より後には入らない', () => {
    const e = ev({ startDate: addDays(TODAY, 5), endDate: addDays(TODAY, 10) });
    expect(occursOn(e, addDays(TODAY, 1))).toBe(false);
    expect(occursOn(e, addDays(TODAY, 8))).toBe(true);
    expect(occursOn(e, addDays(TODAY, 15))).toBe(false);
  });

  it('定期の予定の時間にはタスクを入れない', () => {
    const ts = manyTasks(4, { dailyHours: 2 });
    const r = buildSchedule(ts, [], ctx({}, { recurring: [ev({ weekdays: [1, 2, 3, 4, 5] })] }));
    const weekdayHit = r.placements.filter((p) => {
      const wd = weekdayOf(p.date);
      return wd >= 1 && wd <= 5 && (p.slotStart === 13 || p.slotStart === 14);
    });
    expect(weekdayHit).toEqual([]);
    // 土日は 13・14 時も使う
    expect(r.placements.some((p) => weekdayOf(p.date) === 6 && p.slotStart === 13)).toBe(true);
  });

  it('定期の予定の枠へは動かせず、入っていた予定は同じ日の空き枠へ移す', () => {
    const t = task({ name: 'A' });
    const tue = addDays(TODAY, 1);
    const c = ctx({}, { recurring: [ev({})] });
    const old: Placement[] = [{ id: 'p1', taskId: t.id, date: tue, slotStart: 13, hours: 1, pinned: true }];
    const r = relocateInvalid([t], old, c);
    expect(r.placements[0].date).toBe(tue);
    expect([13, 14]).not.toContain(r.placements[0].slotStart);
    const check = canMoveTo(r.placements, r.placements[0].id, tue, 14, c);
    expect(check).toEqual({ ok: false, reason: 'この枠には「授業」の予定があります' });
  });

  it('保存データの読み込み：おかしな予定は捨て、古いデータは空にする', () => {
    expect(normalizeSettings({ ...DEFAULT_SETTINGS, recurring: undefined }).recurring).toEqual([]);
    const n = normalizeSettings({
      ...DEFAULT_SETTINGS,
      recurring: [ev({}), ev({ id: 'bad', end: 12 }), ev({ id: 'nodays', weekdays: [] }), { foo: 1 }],
    });
    expect(n.recurring.map((e) => e.id)).toEqual(['e1']);
  });
});

describe('昼休み', () => {
  it('初期設定では毎日 12:00〜13:00 が昼休みで、タスクを入れない', () => {
    expect(DEFAULT_SETTINGS.lunchStart).toBe(12);
    const ts = manyTasks(5, { dailyHours: 2 });
    const r = buildSchedule(ts, [], ctx({}, { lunchStart: 12 }));
    expect(r.placements.length).toBeGreaterThan(0);
    expect(r.placements.some((p) => p.slotStart === 12)).toBe(false);
  });

  it('昼休みの時間は変えられ、なしにもできる', () => {
    const ts = manyTasks(5, { dailyHours: 2 });
    const r13 = buildSchedule(ts, [], ctx({}, { lunchStart: 13 }));
    expect(r13.placements.some((p) => p.slotStart === 13)).toBe(false);
    expect(r13.placements.some((p) => p.slotStart === 12)).toBe(true);
    const none = buildSchedule(ts, [], ctx({}, { lunchStart: null }));
    expect(none.placements.some((p) => p.slotStart === 12)).toBe(true);
  });

  it('昼休みの枠へは動かせない', () => {
    const t = task({ name: '移動' });
    const c = ctx({}, { lunchStart: 12 });
    const r = buildSchedule([t], [], c);
    const check = canMoveTo(r.placements, r.placements[0].id, TODAY, 12, c);
    expect(check).toEqual({ ok: false, reason: 'この枠は昼休みです' });
  });

  it('昼休みに入っていた予定は、同じ日の空き枠へ移す', () => {
    const t = task({ name: '昼にあった' });
    const old: Placement[] = [{ id: 'p1', taskId: t.id, date: TODAY, slotStart: 12, hours: 1, pinned: true }];
    const r = relocateInvalid([t], old, ctx({}, { lunchStart: 12 }));
    expect(r.placements).toHaveLength(1);
    expect(r.placements[0].date).toBe(TODAY);
    expect(r.placements[0].slotStart).not.toBe(12);
  });
});

describe('自動スケジュールのルール', () => {
  // 同じ時間帯（午前の2枠）をほしがる2つのタスクで、午前を取れた日数を数える
  const CREATED = new Date(2026, 11, 1).getTime();
  function morningWins(pa: Task['priority'], pb: Task['priority']) {
    const a = task({ name: 'A', dailyHours: 2, timePref: 'morning', priority: pa, createdAt: CREATED });
    const b = task({ name: 'B', dailyHours: 2, timePref: 'morning', priority: pb, createdAt: CREATED + 1 });
    const r = buildSchedule([a, b], [], ctx());
    const days = dateRange(TODAY, 14);
    const wins = (id: string) => days.filter((d) => startsOn(r.placements, d, id).join() === '10,11').length;
    return { a, b, r, days, winsA: wins(a.id), winsB: wins(b.id) };
  }

  it('ルール1: 重要度が同じなら、同じ時間帯は1日ごとに交互に取る', () => {
    const { a, b, r, days, winsA, winsB } = morningWins('medium', 'medium');
    expect(winsA).toBe(7);
    expect(winsB).toBe(7);
    // 毎日どちらか一方が午前、もう一方は別の枠に入る（落とされない）
    for (let i = 0; i < days.length - 1; i++) {
      const aToday = startsOn(r.placements, days[i], a.id).join() === '10,11';
      const aNext = startsOn(r.placements, days[i + 1], a.id).join() === '10,11';
      expect(aToday).not.toBe(aNext);
    }
    expect(hoursOf(own(r.placements, a.id))).toBe(28);
    expect(hoursOf(own(r.placements, b.id))).toBe(28);
  });

  it('ルール1: 重要度に差があれば、その差に応じて先に取る日が多い（高:低 = 3:1）', () => {
    const hl = morningWins('high', 'low');
    expect(hl.winsA + hl.winsB).toBe(14);
    expect(hl.winsA).toBeGreaterThanOrEqual(10);
    expect(hl.winsA).toBeLessThanOrEqual(11);

    const hm = morningWins('high', 'medium'); // 3:2
    expect(hm.winsA).toBeGreaterThanOrEqual(8);
    expect(hm.winsA).toBeLessThanOrEqual(9);
  });

  it('ルール1: 枠が足りない日は、入れなかったタスクも日ごとに入れ替わる', () => {
    const t1 = task({ name: '1', dailyHours: 4, createdAt: CREATED });
    const t2 = task({ name: '2', dailyHours: 4, createdAt: CREATED + 1 });
    const t3 = task({ name: '3', dailyHours: 4, createdAt: CREATED + 2 });
    const r = buildSchedule([t1, t2, t3], [], ctx());
    // 1日8枠 → 毎日1つは入らない。2週間で誰か1つだけが損をし続けない
    const missing = r.unscheduled.map((u) => u.missingDays).sort();
    expect(missing.reduce((x, y) => x + y, 0)).toBe(14);
    expect(Math.max(...missing) - Math.min(...missing)).toBeLessThanOrEqual(1);
  });

  it('ルール1: 作り直しても、日ごとの順番は変わらない', () => {
    const a = task({ name: 'A', timePref: 'morning', priority: 'medium', createdAt: CREATED });
    const b = task({ name: 'B', timePref: 'morning', priority: 'medium', createdAt: CREATED + 1 });
    const r1 = buildSchedule([a, b], [], ctx());
    const tomorrow = addDays(TODAY, 1);
    const r2 = buildSchedule([a, b], [], ctx({ clock: { today: tomorrow, hour: 0 } }));
    expect(startsOn(r2.placements, tomorrow, a.id)).toEqual(startsOn(r1.placements, tomorrow, a.id));
    expect(startsOn(r2.placements, tomorrow, b.id)).toEqual(startsOn(r1.placements, tomorrow, b.id));
  });

  it('「この時間帯だけ」のタスクは、ほかの時間帯がどれだけ空いていても入れない', () => {
    // 午前（10・11時）は2枠だけ。3時間ほしいが、入るのは2時間まで
    const t = task({ name: '朝だけ', dailyHours: 3, timePref: 'morning', timeStrict: true });
    const r = buildSchedule([t], [], ctx());
    expect(r.placements.every((p) => p.slotStart < 12)).toBe(true);
    expect(startsOn(r.placements, TODAY, t.id)).toEqual([10, 11]);
    expect(r.unscheduled).toEqual([expect.objectContaining({ taskId: t.id, missingHours: 14, missingDays: 14 })]);
  });

  it('「なるべく」のタスクは、希望の時間帯がいっぱいならほかの時間帯にも入る', () => {
    const t = task({ name: '朝希望', dailyHours: 3, timePref: 'morning', timeStrict: false });
    const r = buildSchedule([t], [], ctx());
    expect(startsOn(r.placements, TODAY, t.id)).toEqual([10, 11, 12]);
  });

  it('「この時間帯だけ」のタスクは、その時間帯が埋まっている日は入らない', () => {
    const a = task({ name: '夕方A', dailyHours: 3, timePref: 'evening', timeStrict: true, priority: 'high' });
    const b = task({ name: '夕方B', dailyHours: 1, timePref: 'evening', timeStrict: true, priority: 'high' });
    const r = buildSchedule([a, b], [], ctx());
    // 夕方は 16・17・18 時の3枠だけ
    for (const p of r.placements) expect(p.slotStart).toBeGreaterThanOrEqual(16);
    for (const d of dateRange(TODAY, 14)) expect(r.placements.filter((p) => p.date === d).length).toBeLessThanOrEqual(3);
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
