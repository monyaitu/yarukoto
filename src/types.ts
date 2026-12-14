// アプリ全体で使うデータの形

export type Priority = 'high' | 'medium' | 'low';
export type TimePref = 'any' | 'morning' | 'afternoon' | 'evening';
/**
 * 時間の決め方
 * - total: 合計時間を、締め切り（なければ2週間）までに散らして入れる
 * - daily: 締め切り日（なければ2週間）まで、毎日 dailyHours ずつ入れる
 */
export type HoursMode = 'total' | 'daily';

export interface Task {
  id: string;
  name: string;
  mode: HoursMode;
  /** 必要な時間の合計（時間単位。0.5 刻みも可）。daily のときは使わない */
  hours: number;
  /** 1日あたりの時間。total では「1日の上限」（任意）、daily では「毎日入れる時間」（必須） */
  dailyHours: number | null;
  /** 締め切り日 YYYY-MM-DD（なければ null） */
  deadline: string | null;
  priority: Priority;
  timePref: TimePref;
  memo: string;
  done: boolean;
  createdAt: number;
}

/** カレンダーの 1 枠に置かれた、タスクの 1 ブロック */
export interface Placement {
  id: string;
  taskId: string;
  /** YYYY-MM-DD */
  date: string;
  /** 枠の開始時刻（時。例: 10） */
  slotStart: number;
  /** このブロックで進める時間 */
  hours: number;
  /** 手動で動かした（固定）ブロックは作り直しても動かさない */
  pinned: boolean;
}

export interface Settings {
  /** 1つの枠の長さ（時間）。画面では 1 固定。古いデータ（3時間枠）の引き継ぎとテストのために持っている */
  slotLength: number;
  /** 活動開始時刻（時） */
  dayStart: number;
  /** 活動終了時刻（時） */
  dayEnd: number;
  /** バイトの日はこの時刻より後にかかる枠を使えない（時） */
  workCutoff: number;
  /** 毎週バイトの曜日（0=日 … 6=土） */
  workWeekdays: number[];
  /** 曜日ごとの「使わない枠」。キーは曜日 "0"〜"6"、値は枠の開始時刻の配列 */
  blockedSlots: Record<string, number[]>;
}

/** 日付ごとのバイト設定（曜日設定より優先）。true=バイトの日 / false=バイトなし */
export type WorkOverrides = Record<string, boolean>;

export interface Slot {
  start: number;
  end: number;
}

export const DEFAULT_SETTINGS: Settings = {
  slotLength: 1,
  dayStart: 10,
  dayEnd: 19,
  workCutoff: 17,
  workWeekdays: [],
  blockedSlots: {},
};

export const PRIORITY_LABEL: Record<Priority, string> = {
  high: '高',
  medium: '中',
  low: '低',
};

export const TIME_PREF_LABEL: Record<TimePref, string> = {
  any: '指定なし',
  morning: '午前',
  afternoon: '午後',
  evening: '夕方',
};
