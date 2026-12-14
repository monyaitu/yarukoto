import { compareTasks } from '../scheduler';
import { formatHours, formatMDW } from '../dateUtils';
import { PRIORITY_LABEL, TIME_PREF_LABEL, type Placement, type Task } from '../types';

interface Props {
  tasks: Task[];
  placements: Placement[];
  today: string;
  editingId: string | null;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  onToggleDone: (id: string) => void;
}

export default function TaskList({ tasks, placements, today, editingId, onEdit, onDelete, onToggleDone }: Props) {
  const sorted = [...tasks].sort((a, b) => Number(a.done) - Number(b.done) || compareTasks(a, b));

  return (
    <section className="card task-list">
      <h2>
        タスク一覧 <small>（{tasks.filter((t) => !t.done).length}件 未完了）</small>
      </h2>
      {sorted.length === 0 && <p className="empty">まだタスクがありません。左のフォームから追加してください。</p>}
      <ul>
        {sorted.map((t) => {
          const placed = placements.filter((p) => p.taskId === t.id).reduce((s, p) => s + p.hours, 0);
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
                  {t.mode === 'daily' ? (
                    <span className="badge badge-mode">毎日 {formatHours(t.dailyHours ?? 0)}時間</span>
                  ) : (
                    <>
                      <span className="badge">合計 {formatHours(t.hours)}時間</span>
                      {t.dailyHours !== null && <span className="badge">1日 {formatHours(t.dailyHours)}時間まで</span>}
                    </>
                  )}
                  {t.deadline && (
                    <span className={`badge${overdue ? ' badge-danger' : ''}`}>〆 {formatMDW(t.deadline)}</span>
                  )}
                  {t.timePref !== 'any' && <span className="badge">{TIME_PREF_LABEL[t.timePref]}希望</span>}
                  {!t.done &&
                    (t.mode === 'daily' ? (
                      <span className="badge">配置 {formatHours(placed)}h</span>
                    ) : (
                      <span className={`badge${placed + 1e-6 < t.hours ? ' badge-warn' : ' badge-ok'}`}>
                        配置 {formatHours(placed)}/{formatHours(t.hours)}h
                      </span>
                    ))}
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
