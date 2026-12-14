import { formatHours, formatMDW } from '../dateUtils';
import type { Unscheduled } from '../scheduler';
import type { Task } from '../types';

export interface Notice {
  id: string;
  kind: 'success' | 'info' | 'warn';
  text: string;
}

export function NoticeList({ notices, onDismiss }: { notices: Notice[]; onDismiss: (id: string) => void }) {
  if (notices.length === 0) return null;
  return (
    <div className="notices" aria-live="polite">
      {notices.map((n) => (
        <div key={n.id} className={`notice notice-${n.kind}`}>
          <span>{n.text}</span>
          <button type="button" className="close" onClick={() => onDismiss(n.id)} aria-label="閉じる">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}

export function UnscheduledWarning({ items, tasks }: { items: Unscheduled[]; tasks: Task[] }) {
  const taskMap = new Map(tasks.map((t) => [t.id, t]));
  const visible = items.filter((u) => taskMap.has(u.taskId) && !taskMap.get(u.taskId)!.done);
  if (visible.length === 0) return null;

  return (
    <div className="card warning-box" role="alert">
      <h3>⚠ 入りきらなかったタスクがあります</h3>
      <ul>
        {visible.map((u) => {
          const t = taskMap.get(u.taskId)!;
          const dl = t.deadline ? formatMDW(t.deadline) : '';
          let text: string;
          if (u.reason === 'overdue') text = `締め切り（${dl}）を過ぎています`;
          else if (u.reason === 'deadline')
            text = `締め切り（${dl}）までに ${formatHours(u.missingHours)} 時間分が入りません`;
          else text = `2週間の中に ${formatHours(u.missingHours)} 時間分が入りません`;
          if (u.reason !== 'overdue') {
            if (t.mode === 'daily') text += '（空き枠が足りない日があります）';
            else if (t.dailyHours !== null) text += '（1日あたりの時間を増やすと入るかもしれません）';
          }
          return (
            <li key={u.taskId}>
              <strong>{t.name}</strong>：{text}
            </li>
          );
        })}
      </ul>
      <p className="hint">締め切りや必要な時間を見直すか、使わない枠・バイトの日の設定を調整してください。</p>
    </div>
  );
}
