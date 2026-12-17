import { describe, expect, it } from 'vitest';
import {
  advance,
  DEFAULT_FOCUS,
  elapsedMs,
  formatClock,
  formatDuration,
  IDLE,
  normalizeSessions,
  pause,
  remainingMs,
  resume,
  startFocus,
  stop,
  totalsByTask,
  type Session,
} from './focus';

const MIN = 60_000;
// 2026-12-17 10:00（ローカル時刻）
const T0 = new Date(2026, 11, 17, 10, 0).getTime();
let n = 0;
const id = () => `s${++n}`;
const fs = { ...DEFAULT_FOCUS, focusMinutes: 25, breakMinutes: 5 };
const study = { id: 't1', name: '試験勉強' };

describe('集中タイマー', () => {
  it('スタートすると、残り時間が減っていく', () => {
    const s = startFocus(study, fs, T0);
    expect(s.phase).toBe('focus');
    expect(remainingMs(s, T0)).toBe(25 * MIN);
    expect(remainingMs(s, T0 + 10 * MIN)).toBe(15 * MIN);
  });

  it('一時停止している間は進まない', () => {
    let s = startFocus(study, fs, T0);
    s = pause(s, T0 + 10 * MIN);
    expect(remainingMs(s, T0 + 30 * MIN)).toBe(15 * MIN); // 止めている20分は数えない
    s = resume(s, T0 + 30 * MIN);
    expect(remainingMs(s, T0 + 35 * MIN)).toBe(10 * MIN);
  });

  it('集中が終わると、25分の記録を作って休憩に入る', () => {
    const s = startFocus(study, fs, T0);
    const r = advance(s, fs, T0 + 25 * MIN, id);

    expect(r.events).toHaveLength(1);
    const ev = r.events[0];
    expect(ev.type).toBe('focusDone');
    if (ev.type !== 'focusDone') return;
    expect(ev.session).toMatchObject({ taskId: 't1', taskName: '試験勉強', date: '2026-12-17', seconds: 25 * 60 });
    expect(r.state.phase).toBe('break');
    expect(remainingMs(r.state, T0 + 25 * MIN)).toBe(5 * MIN);
  });

  it('まだ時間が残っていれば何も起きない', () => {
    const s = startFocus(study, fs, T0);
    const r = advance(s, fs, T0 + 24 * MIN, id);
    expect(r.events).toEqual([]);
    expect(r.state).toBe(s);
  });

  it('アプリを離れている間に集中も休憩も終わっていたら、まとめて処理する（記録は25分だけ）', () => {
    const s = startFocus(study, fs, T0);
    const r = advance(s, fs, T0 + 60 * MIN, id);

    expect(r.events.map((e) => e.type)).toEqual(['focusDone', 'breakDone']);
    expect(r.state.phase).toBe('idle');
    expect(r.state.taskId).toBe('t1'); // 次に始めるタスクとして覚えている
    const ev = r.events[0];
    if (ev.type === 'focusDone') expect(ev.session?.seconds).toBe(25 * 60);
  });

  it('休憩0分なら、集中が終わったら止まる', () => {
    const noBreak = { ...fs, breakMinutes: 0 };
    const r = advance(startFocus(study, noBreak, T0), noBreak, T0 + 25 * MIN, id);
    expect(r.events.map((e) => e.type)).toEqual(['focusDone']);
    expect(r.state.phase).toBe('idle');
  });

  it('途中で終えると、そこまでの時間を記録する（一時停止の時間は含めない）', () => {
    let s = startFocus(study, fs, T0);
    s = pause(s, T0 + 5 * MIN);
    s = resume(s, T0 + 20 * MIN);
    const r = stop(s, T0 + 27 * MIN, id);
    expect(r.session?.seconds).toBe(12 * 60);
    expect(r.state.phase).toBe('idle');
  });

  it('1分未満で終えたときは記録しない', () => {
    const r = stop(startFocus(study, fs, T0), T0 + 30_000, id);
    expect(r.session).toBeNull();
  });

  it('休憩中に終えても記録は増えない', () => {
    const inBreak = advance(startFocus(study, fs, T0), fs, T0 + 26 * MIN, id).state;
    expect(inBreak.phase).toBe('break');
    expect(stop(inBreak, T0 + 27 * MIN, id).session).toBeNull();
  });

  it('止まっているタイマーは進まない', () => {
    expect(elapsedMs(IDLE, T0)).toBe(0);
    expect(advance(IDLE, fs, T0, id).events).toEqual([]);
  });
});

describe('作業記録の集計', () => {
  const sessions: Session[] = [
    { id: 'a', taskId: 't1', taskName: '試験勉強', date: '2026-12-17', startedAt: 1, seconds: 1500, source: 'timer' },
    { id: 'b', taskId: 't2', taskName: 'レポート', date: '2026-12-17', startedAt: 2, seconds: 3000, source: 'timer' },
    { id: 'c', taskId: 't1', taskName: '試験勉強', date: '2026-12-17', startedAt: 3, seconds: 1500, source: 'manual' },
    { id: 'd', taskId: null, taskName: '読書', date: '2026-12-17', startedAt: 4, seconds: 600, source: 'manual' },
  ];

  it('タスクごとに合計して、多い順に並べる', () => {
    const totals = totalsByTask(sessions);
    expect(totals.map((t) => [t.name, t.seconds])).toEqual([
      ['試験勉強', 3000],
      ['レポート', 3000],
      ['読書', 600],
    ]);
  });

  it('タスク名を変えていたら、今の名前で表示する', () => {
    const totals = totalsByTask(sessions, new Map([['t1', '英語の試験勉強']]));
    expect(totals[0].name).toBe('英語の試験勉強');
  });

  it('時間の表示', () => {
    expect(formatDuration(6600)).toBe('1時間50分');
    expect(formatDuration(1500)).toBe('25分');
    expect(formatDuration(3600)).toBe('1時間');
    expect(formatDuration(20)).toBe('1分未満');
    expect(formatClock(25 * MIN)).toBe('25:00');
    expect(formatClock(65 * MIN)).toBe('1:05:00');
  });

  it('形がおかしい記録は読み込まない', () => {
    const r = normalizeSessions([
      sessions[0],
      { id: 'x', taskName: '日付なし', seconds: 100 },
      { id: 'y', taskName: 'マイナス', date: '2026-12-17', seconds: -5 },
      'ゴミ',
    ]);
    expect(r.map((s) => s.id)).toEqual(['a']);
  });
});
