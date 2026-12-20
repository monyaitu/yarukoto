import { compareTasks, type Thinned } from '../scheduler';
import { formatHours, formatMDW } from '../dateUtils';
import { PRIORITY_LABEL, TIME_PREF_LABEL, type Task } from '../types';

/** 2 → 「1日おき」、3 → 「3日に1回」 */
export function everyDaysLabel(n: number): string {
  return n === 2 ? '1日おき' : `${n}日に1回`;
}

interface Props {
  tasks: Task[];
  /** 枠が足りないため回数を減らしたタスク */
  thinned: Thinned[];
  today: string;
  editingId: string | null;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  onToggleDone: (id: string) => void;
}

export default function TaskList({ tasks, thinned, today, editingId, onEdit, onDelete, onToggleDone }: Props) {
  const sorted = [...tasks].sort((a, b) => Number(a.done) - Number(b.done) || compareTasks(a, b));

  return (
    <section className="card task-list">
      <h2>
        タスク一覧 <small>（{tasks.filter((t) => !t.done).length}件 未完了）</small>
      </h2>
      {sorted.length === 0 && <p className="empty">まだタスクがありません。左のフォームから追加してください。</p>}
      <ul>
        {sorted.map((t) => {
          const overdue = !t.done && t.deadline !== null && t.deadline < today;
          return (
            <li key={t.id} className={`task-item prio-${t.priority}${t.done ? ' done' : ''}${editingId === t.id ? ' editing' : ''}`}>
              <label className="task-check">
                <input type="checkbox" checked={t.done} onChange={() => onToggleDone(t.id)} aria-label="完了" />
              </label>
              <div className="task-body">
                <div className="task-name">{t.name}</div>
                <div className="task-meta">
                  <span className={`badge prio-${t.priority}`}>優先度 {PRIORITY_LABEL[t.priority]}</span>
                  <span className="badge badge-mode">
                    {(() => {
                      const th = !t.done && thinned.find((x) => x.taskId === t.id);
                      return th ? `${everyDaysLabel(th.everyDays)} ${formatHours(t.dailyHours)}時間（枠が足りないため）` : `毎日 ${formatHours(t.dailyHours)}時間`;
                    })()}
                  </span>
                  {t.deadline ? (
                    <span className={`badge${overdue ? ' badge-danger' : ''}`}>〆 {formatMDW(t.deadline)}まで</span>
                  ) : (
                    <span className="badge">締め切りなし</span>
                  )}
                  {t.timePref !== 'any' && <span className="badge">{TIME_PREF_LABEL[t.timePref]}希望</span>}
                </div>
                {t.memo && <div className="task-memo">{t.memo}</div>}
              </div>
              <div className="task-actions">
                <button type="button" onClick={() => onEdit(t.id)}>
                  編集
                </button>
                <button type="button" className="danger" onClick={() => onDelete(t.id)}>
                  削除
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
