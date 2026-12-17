import { useState, type FormEvent } from 'react';
import { addDays, formatMDW } from '../dateUtils';
import { formatDuration, sessionsOn, totalsByTask, type Session } from '../focus';
import { compareTasks, newId } from '../scheduler';
import type { Task } from '../types';

interface Props {
  sessions: Session[];
  tasks: Task[];
  today: string;
  onAdd: (s: Session) => void;
  onDelete: (id: string) => void;
}

const OTHER = '__other__';

function timeOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export default function Records({ sessions, tasks, today, onAdd, onDelete }: Props) {
  const [range, setRange] = useState(7);
  const names = new Map(tasks.map((t) => [t.id, t.name]));
  const days = Array.from({ length: range }, (_, i) => addDays(today, -i));
  const inRange = sessions.filter((s) => s.date >= days[days.length - 1] && s.date <= today);
  const rangeTotals = totalsByTask(inRange, names);
  const rangeSum = inRange.reduce((s, x) => s + x.seconds, 0);

  return (
    <>
      <section className="card records">
        <h2>📊 作業記録</h2>
        <div className="range-tabs">
          {[7, 30].map((n) => (
            <button key={n} type="button" className={range === n ? 'primary' : ''} onClick={() => setRange(n)}>
              {n}日間
            </button>
          ))}
        </div>

        <div className="range-summary">
          <h3>
            {range}日間の合計 <small>{formatDuration(rangeSum)}</small>
          </h3>
          {rangeTotals.length === 0 ? (
            <p className="empty">まだ記録がありません。タイマーで集中すると、ここに記録されます。</p>
          ) : (
            <Bars totals={rangeTotals} />
          )}
        </div>

        {days.map((d) => {
          const list = sessionsOn(sessions, d);
          if (list.length === 0 && d !== today) return null;
          const total = list.reduce((s, x) => s + x.seconds, 0);
          return (
            <div key={d} className="day-record">
              <h3>
                {formatMDW(d)}
                {d === today && <span className="today-label">今日</span>} <small>合計 {formatDuration(total)}</small>
              </h3>
              {list.length === 0 ? (
                <p className="empty">記録なし</p>
              ) : (
                <>
                  <Bars totals={totalsByTask(list, names)} />
                  <details>
                    <summary>くわしく（{list.length}件）</summary>
                    <ul className="session-list">
                      {list.map((s) => (
                        <li key={s.id}>
                          <span className="session-time">{s.startedAt ? `${timeOf(s.startedAt)}〜` : ''}</span>
                          <span className="session-name">{(s.taskId && names.get(s.taskId)) || s.taskName}</span>
                          <span className="session-dur">
                            {formatDuration(s.seconds)}
                            {s.source === 'manual' && <small>（手入力）</small>}
                          </span>
                          <button
                            type="button"
                            className="danger small"
                            onClick={() => window.confirm('この記録を削除しますか？') && onDelete(s.id)}
                          >
                            削除
                          </button>
                        </li>
                      ))}
                    </ul>
                  </details>
                </>
              )}
            </div>
          );
        })}
      </section>

      <ManualAdd tasks={tasks} today={today} onAdd={onAdd} />
    </>
  );
}

function Bars({ totals }: { totals: ReturnType<typeof totalsByTask> }) {
  const max = Math.max(...totals.map((t) => t.seconds), 1);
  return (
    <ul className="bars">
      {totals.map((t) => (
        <li key={t.key}>
          <span className="bar-name">{t.name}</span>
          <span className="bar-track">
            <span className="bar-fill" style={{ width: `${Math.max(2, Math.round((t.seconds / max) * 100))}%` }} />
          </span>
          <span className="bar-value">{formatDuration(t.seconds)}</span>
        </li>
      ))}
    </ul>
  );
}

/** タイマーを使わなかった作業を、あとから手で記録する */
function ManualAdd({ tasks, today, onAdd }: { tasks: Task[]; today: string; onAdd: (s: Session) => void }) {
  const choices = [...tasks].sort((a, b) => Number(a.done) - Number(b.done) || compareTasks(a, b));
  const [date, setDate] = useState(today);
  const [taskId, setTaskId] = useState(choices[0]?.id ?? OTHER);
  const [otherName, setOtherName] = useState('');
  const [minutes, setMinutes] = useState('30');
  const [startTime, setStartTime] = useState('');
  const [error, setError] = useState('');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const min = Number(minutes);
    if (!Number.isFinite(min) || min <= 0 || min > 24 * 60) return setError('時間（分）を正しく入力してください');
    if (!date) return setError('日付を入力してください');
    const task = tasks.find((t) => t.id === taskId);
    const name = task ? task.name : otherName.trim() || 'その他';
    const [y, m, d] = date.split('-').map(Number);
    const [hh, mm] = startTime ? startTime.split(':').map(Number) : [0, 0];
    onAdd({
      id: newId(),
      taskId: task ? task.id : null,
      taskName: name,
      date,
      startedAt: startTime ? new Date(y, m - 1, d, hh, mm).getTime() : 0,
      seconds: Math.round(min * 60),
      source: 'manual',
    });
    setError('');
    setMinutes('30');
    setStartTime('');
  };

  return (
    <form className="card manual-add" onSubmit={submit}>
      <h2>記録を手で追加</h2>
      <p className="hint">タイマーを使わずに作業したときは、ここから記録できます。</p>
      <div className="field-row">
        <label className="field">
          <span>日付</span>
          <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          <span>開始時刻（任意）</span>
          <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
        </label>
      </div>
      <div className="field-row">
        <label className="field">
          <span>何をしたか</span>
          <select value={taskId} onChange={(e) => setTaskId(e.target.value)}>
            {choices.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.done ? '（完了）' : ''}
              </option>
            ))}
            <option value={OTHER}>その他（名前を入力）</option>
          </select>
        </label>
        <label className="field">
          <span>時間（分）</span>
          <input type="number" min="1" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </label>
      </div>
      {taskId === OTHER && (
        <label className="field">
          <span>名前</span>
          <input value={otherName} onChange={(e) => setOtherName(e.target.value)} placeholder="例：読書" />
        </label>
      )}
      {error && <p className="form-error">{error}</p>}
      <button type="submit" className="primary">
        記録する
      </button>
    </form>
  );
}
