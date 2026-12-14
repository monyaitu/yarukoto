import { useEffect, useState, type FormEvent } from 'react';
import { PRIORITY_LABEL, TIME_PREF_LABEL, type Priority, type Task, type TimePref } from '../types';

export type TaskInput = Omit<Task, 'id' | 'done' | 'createdAt'>;

interface Props {
  editing: Task | null;
  onSubmit: (input: TaskInput) => void;
  onCancel: () => void;
}

const empty = { name: '', hours: '3', deadline: '', priority: 'medium' as Priority, timePref: 'any' as TimePref, memo: '' };

export default function TaskForm({ editing, onSubmit, onCancel }: Props) {
  const [form, setForm] = useState(empty);
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    if (editing) {
      setForm({
        name: editing.name,
        hours: String(editing.hours),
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
    const hours = Number(form.hours);
    if (!name) return setError('タスク名を入力してください');
    if (!Number.isFinite(hours) || hours <= 0) return setError('必要な時間は 0 より大きい数で入力してください');
    if (hours > 200) return setError('必要な時間が大きすぎます');
    onSubmit({
      name,
      hours: Math.round(hours * 2) / 2,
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

      <div className="field-row">
        <label className="field">
          <span>必要な時間（時間）</span>
          <input
            type="number"
            min="0.5"
            step="0.5"
            value={form.hours}
            onChange={(e) => set('hours', e.target.value)}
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

      <label className="field">
        <span>メモ（任意）</span>
        <textarea rows={2} value={form.memo} onChange={(e) => set('memo', e.target.value)} />
      </label>

      <p className="hint">3時間を超えるタスクは、複数の枠に分けて配置されます。</p>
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
