// アプリ全体で使うデータの形

export type Priority = 'high' | 'medium' | 'low';
export type TimePref = 'any' | 'morning' | 'afternoon' | 'evening';

/**
 * タスク：今日から締め切り日まで、毎日 dailyHours 時間ずつ入れる。
 * 締め切りがなければ、ずっと毎日入れる。
 */
export interface Task {
  id: string;
  name: string;
  /** 1日あたりの時間（0.5 刻みも可） */
  dailyHours: number;
  /** 締め切り日 YYYY-MM-DD（なければ null） */
  deadline: string | null;
  priority: Priority;
  timePref: TimePref;
  /** true なら希望の時間帯の枠だけに入れる（ほかの時間帯には入れない） */
  timeStrict: boolean;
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

/** 周期的に入る予定（授業・部活など）。この時間にはタスクを入れない */
export interface RecurringEvent {
  id: string;
  name: string;
  /** 何曜日に入るか（0=日 … 6=土）。全部なら毎日 */
  weekdays: number[];
  /** 開始・終了時刻（時） */
  start: number;
  end: number;
  /** 1 = 毎週、2 = 隔週、3 = 3週ごと、4 = 4週ごと */
  intervalWeeks: number;
  /** この日から始まる（隔週の数え始めもこの日の週） */
  startDate: string;
  /** この日まで（null ならずっと） */
  endDate: string | null;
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
  /** 毎日の昼休み（この時刻から1時間）。null なら昼休みなし */
  lunchStart: number | null;
  /** 周期的に入る予定 */
  recurring: RecurringEvent[];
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
  lunchStart: 12,
  recurring: [],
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
