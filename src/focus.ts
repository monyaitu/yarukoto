// 集中タイマーと作業記録の計算（画面とは独立。src/focus.test.ts でテスト）
//
// - タイマーは「いつ始めたか・どれだけ進んだか」を時刻で持つので、
//   アプリを閉じたり別のアプリを見ていたりしても、戻ったときに正しく計算できる
// - 集中が終わると、その時間を作業記録（Session）として残し、休憩に入る

import { toDateStr } from './dateUtils';

export interface FocusSettings {
  /** 集中する時間（分） */
  focusMinutes: number;
  /** 休憩の時間（分）。0 なら休憩なし */
  breakMinutes: number;
  /** 終わったときに音を鳴らす */
  sound: boolean;
}

export const DEFAULT_FOCUS: FocusSettings = { focusMinutes: 25, breakMinutes: 5, sound: true };

/** 作業記録の1件 */
export interface Session {
  id: string;
  /** タスクの id（「その他」のときは null） */
  taskId: string | null;
  /** 記録したときのタスク名（あとでタスクを消しても記録は残る） */
  taskName: string;
  /** 始めた日 YYYY-MM-DD */
  date: string;
  /** 始めた時刻（ミリ秒） */
  startedAt: number;
  /** 作業した時間（秒） */
  seconds: number;
  source: 'timer' | 'manual';
}

export type TimerPhase = 'idle' | 'focus' | 'break';

export interface TimerState {
  phase: TimerPhase;
  /** 取り組んでいるタスク（休憩中・停止中も「次に始めるタスク」として覚えておく） */
  taskId: string | null;
  taskName: string;
  /** いまのフェーズの長さ（ミリ秒） */
  durationMs: number;
  /** いまのフェーズを始めた時刻 */
  phaseStartedAt: number;
  /** 動いているなら、最後に動き始めた時刻。一時停止中は null */
  runningSince: number | null;
  /** runningSince より前に進んだ時間（一時停止をはさんだ分） */
  accumulatedMs: number;
}

export const IDLE: TimerState = {
  phase: 'idle',
  taskId: null,
  taskName: '',
  durationMs: 0,
  phaseStartedAt: 0,
  runningSince: null,
  accumulatedMs: 0,
};

/** これより短い集中は記録しない（押し間違い対策） */
export const MIN_RECORD_SECONDS = 60;

const MIN = 60_000;

export function elapsedMs(s: TimerState, now: number): number {
  const running = s.runningSince !== null ? Math.max(0, now - s.runningSince) : 0;
  return Math.min(s.durationMs, s.accumulatedMs + running);
}

export function remainingMs(s: TimerState, now: number): number {
  return Math.max(0, s.durationMs - elapsedMs(s, now));
}

/** 動いているなら、終わる時刻 */
export function endsAt(s: TimerState): number | null {
  return s.runningSince === null ? null : s.runningSince + s.durationMs - s.accumulatedMs;
}

export function startFocus(task: { id: string | null; name: string }, fs: FocusSettings, now: number): TimerState {
  return {
    phase: 'focus',
    taskId: task.id,
    taskName: task.name,
    durationMs: fs.focusMinutes * MIN,
    phaseStartedAt: now,
    runningSince: now,
    accumulatedMs: 0,
  };
}

function startBreak(s: TimerState, fs: FocusSettings, at: number): TimerState {
  if (fs.breakMinutes <= 0) return { ...IDLE, taskId: s.taskId, taskName: s.taskName };
  return {
    phase: 'break',
    taskId: s.taskId,
    taskName: s.taskName,
    durationMs: fs.breakMinutes * MIN,
    phaseStartedAt: at,
    runningSince: at,
    accumulatedMs: 0,
  };
}

export function pause(s: TimerState, now: number): TimerState {
  if (s.runningSince === null) return s;
  return { ...s, accumulatedMs: elapsedMs(s, now), runningSince: null };
}

export function resume(s: TimerState, now: number): TimerState {
  if (s.phase === 'idle' || s.runningSince !== null) return s;
  return { ...s, runningSince: now };
}

function makeSession(s: TimerState, seconds: number, newId: () => string): Session | null {
  const sec = Math.round(seconds);
  if (sec < MIN_RECORD_SECONDS) return null;
  return {
    id: newId(),
    taskId: s.taskId,
    taskName: s.taskName,
    date: toDateStr(new Date(s.phaseStartedAt)),
    startedAt: s.phaseStartedAt,
    seconds: sec,
    source: 'timer',
  };
}

export type TimerEvent =
  | { type: 'focusDone'; session: Session | null; breakMinutes: number }
  | { type: 'breakDone'; taskName: string };

/**
 * 時間がたって終わったフェーズを進める。
 * 離れている間に「集中 → 休憩」が両方終わっていても、まとめて正しく処理する。
 */
export function advance(
  s: TimerState,
  fs: FocusSettings,
  now: number,
  newId: () => string,
): { state: TimerState; events: TimerEvent[] } {
  const events: TimerEvent[] = [];
  let cur = s;
  for (let guard = 0; guard < 4; guard++) {
    const end = endsAt(cur);
    if (cur.phase === 'idle' || end === null || end > now) break;
    if (cur.phase === 'focus') {
      events.push({ type: 'focusDone', session: makeSession(cur, cur.durationMs / 1000, newId), breakMinutes: fs.breakMinutes });
      cur = startBreak(cur, fs, end);
    } else {
      events.push({ type: 'breakDone', taskName: cur.taskName });
      cur = { ...IDLE, taskId: cur.taskId, taskName: cur.taskName };
    }
  }
  return { state: cur, events };
}

/** 途中で終える。集中中なら、そこまでの時間を記録する */
export function stop(s: TimerState, now: number, newId: () => string): { state: TimerState; session: Session | null } {
  const session = s.phase === 'focus' ? makeSession(s, elapsedMs(s, now) / 1000, newId) : null;
  return { state: { ...IDLE, taskId: s.taskId, taskName: s.taskName }, session };
}

// ---------- 記録の集計 ----------

export interface TaskTotal {
  key: string;
  taskId: string | null;
  name: string;
  seconds: number;
}

/** sessions を「タスクごとの合計」にまとめる（多い順） */
export function totalsByTask(sessions: Session[], currentNames: Map<string, string> = new Map()): TaskTotal[] {
  const map = new Map<string, TaskTotal>();
  for (const s of sessions) {
    const key = s.taskId ?? `name:${s.taskName}`;
    const name = (s.taskId && currentNames.get(s.taskId)) || s.taskName;
    const cur = map.get(key) ?? { key, taskId: s.taskId, name, seconds: 0 };
    cur.seconds += s.seconds;
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => b.seconds - a.seconds);
}

export function sessionsOn(sessions: Session[], date: string): Session[] {
  return sessions.filter((s) => s.date === date).sort((a, b) => a.startedAt - b.startedAt);
}

export function secondsOn(sessions: Session[], date: string, taskId?: string): number {
  return sessions
    .filter((s) => s.date === date && (taskId === undefined || s.taskId === taskId))
    .reduce((sum, s) => sum + s.seconds, 0);
}

// ---------- 表示用 ----------

/** 6600 → "1時間50分" / 1500 → "25分" / 30 → "1分未満" */
export function formatDuration(seconds: number): string {
  const totalMin = Math.round(seconds / 60);
  if (seconds > 0 && totalMin === 0) return '1分未満';
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}分`;
  return m === 0 ? `${h}時間` : `${h}時間${m}分`;
}

/** 残り時間の表示 "24:59" / "1:05:00" */
export function formatClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

// ---------- 保存データの形チェック ----------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const clampMin = (v: unknown, def: number, min: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= 600 ? v : def;

export function normalizeFocusSettings(v: unknown): FocusSettings {
  if (!isObj(v)) return DEFAULT_FOCUS;
  return {
    focusMinutes: clampMin(v.focusMinutes, DEFAULT_FOCUS.focusMinutes, 1),
    breakMinutes: clampMin(v.breakMinutes, DEFAULT_FOCUS.breakMinutes, 0),
    sound: typeof v.sound === 'boolean' ? v.sound : true,
  };
}

export function normalizeSessions(v: unknown): Session[] {
  if (!Array.isArray(v)) return [];
  const out: Session[] = [];
  for (const x of v) {
    if (!isObj(x)) continue;
    if (typeof x.id !== 'string' || typeof x.taskName !== 'string') continue;
    if (typeof x.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x.date)) continue;
    if (typeof x.seconds !== 'number' || !(x.seconds > 0)) continue;
    out.push({
      id: x.id,
      taskId: typeof x.taskId === 'string' ? x.taskId : null,
      taskName: x.taskName,
      date: x.date,
      startedAt: typeof x.startedAt === 'number' ? x.startedAt : 0,
      seconds: Math.round(x.seconds),
      source: x.source === 'manual' ? 'manual' : 'timer',
    });
  }
  return out;
}

export function normalizeTimer(v: unknown): TimerState {
  if (!isObj(v)) return IDLE;
  const phase = v.phase === 'focus' || v.phase === 'break' ? v.phase : 'idle';
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  return {
    phase,
    taskId: typeof v.taskId === 'string' ? v.taskId : null,
    taskName: typeof v.taskName === 'string' ? v.taskName : '',
    durationMs: num(v.durationMs),
    phaseStartedAt: num(v.phaseStartedAt),
    runningSince: typeof v.runningSince === 'number' ? v.runningSince : null,
    accumulatedMs: num(v.accumulatedMs),
  };
}
