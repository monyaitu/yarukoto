import { useEffect, useState, type FormEvent } from 'react';
import { PRIORITY_LABEL, TIME_PREF_LABEL, type Priority, type Task, type TimePref } from '../types';

export type TaskInput = Omit<Task, 'id' | 'done' | 'createdAt'>;

interface Props {
  editing: Task | null;
  onSubmit: (input: TaskInput) => void;
  onCancel: () => void;
}

/** 時間帯の範囲（slots.ts の slotPeriod と同じ区切り） */
const PERIOD_RANGE: Record<Exclude<TimePref, 'any'>, string> = {
  morning: '12時より前に始まる枠',
  afternoon: '12時〜16時に始まる枠',
  evening: '16時以降に始まる枠',
};

const empty = {
  name: '',
  dailyHours: '1',
  deadline: '',
  priority: 'medium' as Priority,
  timePref: 'any' as TimePref,
  timeStrict: false,
  memo: '',
};

export default function TaskForm({ editing, onSubmit, onCancel }: Props) {
  const [form, setForm] = useState(empty);
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    if (editing) {
      setForm({
        name: editing.name,
        dailyHours: String(editing.dailyHours),
        deadline: editing.deadline ?? '',
        priority: editing.priority,
        timePref: editing.timePref,
        timeStrict: editing.timeStrict,
        memo: editing.memo,
      });
    } else {
      setForm(empty);
    }
  }, [editing]);

  const set = <K extends keyof typeof empty>(key: K, value: (typeof empty)[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = form.name.trim();
    if (!name) return setError('タスク名を入力してください');
    const daily = Number(form.dailyHours);
    if (form.dailyHours.trim() === '' || !Number.isFinite(daily) || daily <= 0) {
      return setError('1日あたりの時間は 0 より大きい数で入力してください');
    }
    if (daily > 24) return setError('1日あたりの時間が大きすぎます');

    onSubmit({
      name,
      dailyHours: Math.round(daily * 2) / 2,
      deadline: form.deadline || null,
      priority: form.priority,
      timePref: form.timePref,
      timeStrict: form.timePref !== 'any' && form.timeStrict,
      memo: form.memo.trim(),
    });
    setError('');
    if (!editing) setForm(empty);
  };

  return (
    <form className="card task-form" onSubmit={submit}>
      <h2>{editing ? 'タスクを編集' : 'タスクを追加'}</h2>

      <label className="field">
        <span>
          タスク名 <em className="required">必須</em>
        </span>
        <input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="例：試験勉強" />
      </label>

      <div className="field-row">
        <label className="field">
          <span>
            1日あたりの時間 <em className="required">必須</em>
          </span>
          <input
            type="number"
            min="0.5"
            step="0.5"
            inputMode="decimal"
            value={form.dailyHours}
            onChange={(e) => set('dailyHours', e.target.value)}
          />
        </label>
        <label className="field">
          <span>締め切り日（任意）</span>
          <input type="date" value={form.deadline} onChange={(e) => set('deadline', e.target.value)} />
        </label>
      </div>

      <div className="field-row">
        <label className="field">
          <span>優先度</span>
          <select value={form.priority} onChange={(e) => set('priority', e.target.value as Priority)}>
            {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>希望する時間帯</span>
          <select value={form.timePref} onChange={(e) => set('timePref', e.target.value as TimePref)}>
            {(Object.keys(TIME_PREF_LABEL) as TimePref[]).map((p) => (
              <option key={p} value={p}>
                {TIME_PREF_LABEL[p]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {form.timePref !== 'any' && (
        <div className="field time-strict">
          <div className="weekday-checks">
            <label className="chip">
              <input type="radio" name="timeStrict" checked={!form.timeStrict} onChange={() => set('timeStrict', false)} />
              なるべくこの時間帯
            </label>
            <label className="chip">
              <input type="radio" name="timeStrict" checked={form.timeStrict} onChange={() => set('timeStrict', true)} />
              この時間帯だけ
            </label>
          </div>
          <p className="hint">
            {form.timeStrict
              ? `${TIME_PREF_LABEL[form.timePref]}（${PERIOD_RANGE[form.timePref]}）の枠にしか入れません。空いていない日は入りません。`
              : `${TIME_PREF_LABEL[form.timePref]}（${PERIOD_RANGE[form.timePref]}）がいっぱいなら、ほかの時間帯にも入れます。`}
          </p>
        </div>
      )}

      <label className="field">
        <span>メモ（任意）</span>
        <textarea rows={2} value={form.memo} onChange={(e) => set('memo', e.target.value)} />
      </label>

      <p className="hint">
        今日から締め切り日まで、毎日この時間を入れます（同じ日の分は続いた枠にまとめます）。締め切りがなければ、ずっと毎日入れます。空き枠が足りない日だけ、重要度が低いタスクを休みにします（空いている日は毎日入れます）。
      </p>
      {error && <p className="form-error">{error}</p>}

      <div className="buttons">
        <button type="submit" className="primary">
          {editing ? '更新する' : '追加する'}
        </button>
        {editing && (
          <button type="button" onClick={onCancel}>
            キャンセル
          </button>
        )}
      </div>
    </form>
  );
}
