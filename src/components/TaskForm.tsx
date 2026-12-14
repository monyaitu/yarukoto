import { useEffect, useState, type FormEvent } from 'react';
import { PRIORITY_LABEL, TIME_PREF_LABEL, type HoursMode, type Priority, type Task, type TimePref } from '../types';

export type TaskInput = Omit<Task, 'id' | 'done' | 'createdAt'>;

interface Props {
  editing: Task | null;
  onSubmit: (input: TaskInput) => void;
  onCancel: () => void;
}

const empty = {
  name: '',
  mode: 'total' as HoursMode,
  hours: '3',
  dailyHours: '',
  deadline: '',
  priority: 'medium' as Priority,
  timePref: 'any' as TimePref,
  memo: '',
};

const roundHalf = (n: number) => Math.round(n * 2) / 2;

export default function TaskForm({ editing, onSubmit, onCancel }: Props) {
  const [form, setForm] = useState(empty);
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    if (editing) {
      setForm({
        name: editing.name,
        mode: editing.mode,
        hours: String(editing.hours),
        dailyHours: editing.dailyHours === null ? '' : String(editing.dailyHours),
        deadline: editing.deadline ?? '',
        priority: editing.priority,
        timePref: editing.timePref,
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

    const daily = form.dailyHours.trim() === '' ? null : Number(form.dailyHours);
    if (daily !== null && (!Number.isFinite(daily) || daily <= 0)) {
      return setError('1日あたりの時間は 0 より大きい数で入力してください');
    }
    if (daily !== null && daily > 24) return setError('1日あたりの時間が大きすぎます');

    let hours: number;
    if (form.mode === 'daily') {
      if (daily === null) return setError('「毎日の時間で指定」では、1日あたりの時間を入力してください');
      hours = daily; // 毎日のタスクでは合計時間は使わない
    } else {
      hours = Number(form.hours);
      if (!Number.isFinite(hours) || hours <= 0) return setError('必要な時間は 0 より大きい数で入力してください');
      if (hours > 200) return setError('必要な時間が大きすぎます');
    }

    onSubmit({
      name,
      mode: form.mode,
      hours: roundHalf(hours),
      dailyHours: daily === null ? null : roundHalf(daily),
      deadline: form.deadline || null,
      priority: form.priority,
      timePref: form.timePref,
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
        <input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="例：レポートを書く" />
      </label>

      <fieldset className="mode-select">
        <legend>時間の決め方</legend>
        <label className={`mode-option${form.mode === 'total' ? ' active' : ''}`}>
          <input type="radio" name="mode" checked={form.mode === 'total'} onChange={() => set('mode', 'total')} />
          <span>
            <strong>合計時間で指定</strong>
            <small>例：レポートに合計6時間</small>
          </span>
        </label>
        <label className={`mode-option${form.mode === 'daily' ? ' active' : ''}`}>
          <input type="radio" name="mode" checked={form.mode === 'daily'} onChange={() => set('mode', 'daily')} />
          <span>
            <strong>毎日の時間で指定</strong>
            <small>例：試験まで毎日2時間</small>
          </span>
        </label>
      </fieldset>

      <div className="field-row">
        {form.mode === 'total' && (
          <label className="field">
            <span>必要な時間（合計）</span>
            <input type="number" min="0.5" step="0.5" inputMode="decimal" value={form.hours} onChange={(e) => set('hours', e.target.value)} />
          </label>
        )}
        <label className="field">
          <span>
            1日あたりの時間
            {form.mode === 'daily' ? <em className="required">必須</em> : '（任意）'}
          </span>
          <input
            type="number"
            min="0.5"
            step="0.5"
            inputMode="decimal"
            value={form.dailyHours}
            placeholder={form.mode === 'total' ? '例：2' : ''}
            onChange={(e) => set('dailyHours', e.target.value)}
          />
        </label>
      </div>

      <div className="field-row">
        <label className="field">
          <span>締め切り日（任意）</span>
          <input type="date" value={form.deadline} onChange={(e) => set('deadline', e.target.value)} />
        </label>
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
      </div>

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

      <label className="field">
        <span>メモ（任意）</span>
        <textarea rows={2} value={form.memo} onChange={(e) => set('memo', e.target.value)} />
      </label>

      <p className="hint">
        {form.mode === 'total'
          ? '締め切り（なければ2週間）までの間に、なるべく均等に散らして入れます。1日あたりの時間を入れると、その時間ずつに区切って入れます（空欄なら1日3時間まで）。同じ日の分は、なるべく続けて入れます。'
          : '今日から締め切り日まで、毎日この時間を入れます。締め切りがなければ2週間ずっと入れます。'}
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
