import { useEffect, useState } from 'react';
import { compareTasks } from '../scheduler';
import { formatClock, formatDuration, secondsOn, type FocusSettings, type Session } from '../focus';
import { formatHours } from '../dateUtils';
import { playChime, unlockAudio } from '../sound';
import type { FocusTimer } from '../useFocusTimer';
import type { Placement, Task } from '../types';

interface Props {
  focus: FocusTimer;
  fs: FocusSettings;
  onChangeFs: (fs: FocusSettings) => void;
  tasks: Task[];
  placements: Placement[];
  sessions: Session[];
  today: string;
}

const OTHER = '__other__';

export default function FocusTimerPanel({ focus, fs, onChangeFs, tasks, placements, sessions, today }: Props) {
  const { timer, remaining } = focus;

  // 今日の予定（カレンダーで今日に入っている時間）
  const plannedToday = new Map<string, number>();
  for (const p of placements) {
    if (p.date === today) plannedToday.set(p.taskId, (plannedToday.get(p.taskId) ?? 0) + p.hours);
  }
  const active = tasks.filter((t) => !t.done).sort(compareTasks);
  const todays = active.filter((t) => plannedToday.has(t.id));
  const others = active.filter((t) => !plannedToday.has(t.id));

  const [selected, setSelected] = useState<string>(() => timer.taskId ?? todays[0]?.id ?? others[0]?.id ?? OTHER);
  const [otherName, setOtherName] = useState(timer.taskId === null && timer.taskName ? timer.taskName : '');

  // 選んでいたタスクが消えたら選び直す
  useEffect(() => {
    if (selected !== OTHER && !active.some((t) => t.id === selected)) {
      setSelected(todays[0]?.id ?? others[0]?.id ?? OTHER);
    }
  }, [active, selected, todays, others]);

  const startSelected = (taskId = selected) => {
    if (taskId === OTHER) {
      focus.start({ id: null, name: otherName.trim() || 'その他' });
    } else {
      const t = tasks.find((x) => x.id === taskId);
      if (t) focus.start({ id: t.id, name: t.name });
    }
  };

  const setMinutes = (key: 'focusMinutes' | 'breakMinutes', n: number) => {
    onChangeFs({ ...fs, [key]: n });
  };

  const running = timer.phase !== 'idle';
  const paused = running && timer.runningSince === null;
  const progress = running && timer.durationMs > 0 ? 1 - remaining / timer.durationMs : 0;
  const todayTotal = secondsOn(sessions, today);

  return (
    <section className={`card timer-card phase-${timer.phase}`}>
      <h2>⏱ 集中タイマー</h2>

      {running ? (
        <div className="timer-running">
          <div className="timer-phase">
            {timer.phase === 'focus' ? '集中中' : '休憩中'}
            {paused && '（一時停止）'}
          </div>
          <div className="timer-task">{timer.taskName}</div>
          <div className="timer-clock" aria-live="off">
            {formatClock(remaining)}
          </div>
          <div className="timer-progress">
            <div style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
          <div className="buttons timer-buttons">
            {paused ? (
              <button type="button" className="primary big" onClick={focus.resumeTimer}>
                ▶ 再開
              </button>
            ) : (
              <button type="button" className="big" onClick={focus.pauseTimer}>
                ⏸ 一時停止
              </button>
            )}
            {timer.phase === 'break' && (
              <button
                type="button"
                className="primary big"
                onClick={() => focus.start({ id: timer.taskId, name: timer.taskName })}
              >
                休憩をとばして集中
              </button>
            )}
            <button type="button" className="big" onClick={focus.stopTimer}>
              ■ 終わる
            </button>
          </div>
          {timer.phase === 'focus' && <p className="hint">「終わる」を押すと、そこまでの時間が記録されます（1分未満は記録しません）。</p>}
        </div>
      ) : (
        <div className="timer-setup">
          <label className="field">
            <span>何をしますか？</span>
            <select value={selected} onChange={(e) => setSelected(e.target.value)}>
              {todays.length > 0 && (
                <optgroup label="今日の予定">
                  {todays.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}（今日 {formatHours(plannedToday.get(t.id) ?? 0)}時間）
                    </option>
                  ))}
                </optgroup>
              )}
              {others.length > 0 && (
                <optgroup label="ほかのタスク">
                  {others.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </optgroup>
              )}
              <option value={OTHER}>その他（名前を入力）</option>
            </select>
          </label>
          {selected === OTHER && (
            <label className="field">
              <span>名前</span>
              <input value={otherName} onChange={(e) => setOtherName(e.target.value)} placeholder="例：読書" />
            </label>
          )}

          <div className="timer-settings">
            <MinutesInput
              label="集中（分）"
              value={fs.focusMinutes}
              min={1}
              presets={[15, 25, 45, 60, 90]}
              onCommit={(n) => setMinutes('focusMinutes', n)}
            />
            <MinutesInput
              label="休憩（分）"
              value={fs.breakMinutes}
              min={0}
              presets={[0, 5, 10, 15]}
              onCommit={(n) => setMinutes('breakMinutes', n)}
            />
          </div>
          <div className="timer-sound">
            <label className="chip">
              <input type="checkbox" checked={fs.sound} onChange={(e) => onChangeFs({ ...fs, sound: e.target.checked })} />
              終わったら音を鳴らす
            </label>
            <button
              type="button"
              className="link"
              onClick={() => {
                unlockAudio();
                playChime('focus');
              }}
            >
              音を試す
            </button>
          </div>

          <button type="button" className="primary big timer-start" onClick={() => startSelected()}>
            ▶ 集中スタート（{fs.focusMinutes}分）
          </button>
          <p className="hint">
            タイマー中は画面が消えないようにします。アプリを閉じたり画面を消したりすると音は鳴りませんが、戻ってきたときに時間は正しく記録されます。iPhone
            はマナーモードだと音が鳴らないことがあります。
          </p>
        </div>
      )}

      <div className="today-plan">
        <h3>
          今日の記録 <small>合計 {formatDuration(todayTotal)}</small>
        </h3>
        {todays.length === 0 && todayTotal === 0 && <p className="empty">今日の予定に入っているタスクはありません。</p>}
        <ul>
          {todays.map((t) => {
            const plannedSec = (plannedToday.get(t.id) ?? 0) * 3600;
            const doneSec = secondsOn(sessions, today, t.id);
            const ratio = plannedSec > 0 ? Math.min(1, doneSec / plannedSec) : 0;
            return (
              <li key={t.id} className={`plan-row prio-${t.priority}`}>
                <div className="plan-main">
                  <span className="plan-name">{t.name}</span>
                  <span className="plan-nums">
                    {formatDuration(doneSec)} / 予定 {formatHours(plannedToday.get(t.id) ?? 0)}時間
                    {doneSec >= plannedSec && plannedSec > 0 && ' ✅'}
                  </span>
                </div>
                <div className="plan-bar">
                  <div style={{ width: `${Math.round(ratio * 100)}%` }} />
                </div>
                {!running && (
                  <button type="button" className="plan-start" onClick={() => startSelected(t.id)} aria-label={`${t.name}の集中を始める`}>
                    ▶
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

/** 分数の入力欄。入力中は自由に書けて（空にもできる）、欄を離れたときに確定する */
function MinutesInput({
  label,
  value,
  min,
  presets,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  presets: number[];
  onCommit: (n: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  const commit = () => {
    const n = Math.round(Number(draft));
    if (draft.trim() === '' || !Number.isFinite(n)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.min(600, Math.max(min, n));
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };

  return (
    <div className="field minutes-field">
      <label>
        <span>{label}</span>
        <input
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          value={draft}
          onChange={(e) => setDraft(e.target.value.replace(/[^0-9０-９]/g, '').replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xfee0)))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
      </label>
      <div className="minute-presets">
        {presets.map((p) => (
          <button
            key={p}
            type="button"
            className={p === value ? 'active' : ''}
            onClick={() => onCommit(p)}
          >
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}
