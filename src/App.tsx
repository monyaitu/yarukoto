import { useCallback, useMemo, useState } from 'react';
import Calendar from './components/Calendar';
import { NoticeList, UnscheduledWarning, type Notice } from './components/Notices';
import SettingsPanel from './components/SettingsPanel';
import TaskForm, { type TaskInput } from './components/TaskForm';
import TaskList from './components/TaskList';
import { dateRange, formatHour, formatMDW } from './dateUtils';
import {
  buildSchedule,
  movePlacement,
  newId,
  relocateInvalid,
  SCHEDULE_DAYS,
  type RelocateResult,
  type ScheduleContext,
  type Unscheduled,
} from './scheduler';
import BackupPanel, { daysSince } from './components/BackupPanel';
import type { BackupData } from './backup';
import {
  normalizeOverrides,
  normalizePlacements,
  normalizeSettings,
  normalizeTasks,
  splitLongPlacements,
} from './normalize';
import { findSlot, getSlots, isWorkDay } from './slots';
import { useClock, useStoredState } from './storage';
import { DEFAULT_SETTINGS, type Placement, type Settings, type Task, type WorkOverrides } from './types';
import { APP_VERSION } from './version';

export default function App() {
  const [tasks, setTasks] = useStoredState<Task[]>('tasks', [], normalizeTasks);
  // 3時間枠だったころのブロックは、読み込むときに1時間ずつに分ける
  const [placements, setPlacements] = useStoredState<Placement[]>('placements', [], (v) =>
    splitLongPlacements(normalizePlacements(v)),
  );
  const [settings, setSettings] = useStoredState<Settings>('settings', DEFAULT_SETTINGS, normalizeSettings);
  const [overrides, setOverrides] = useStoredState<WorkOverrides>('workOverrides', {}, normalizeOverrides);
  const [unscheduled, setUnscheduled] = useStoredState<Unscheduled[]>('unscheduled', [], (v) =>
    Array.isArray(v) ? (v as Unscheduled[]).filter((u) => typeof u?.missingDays === 'number') : [],
  );
  const [dirty, setDirty] = useStoredState<boolean>('dirty', false, (v) => v === true);
  const [lastBackupAt, setLastBackupAt] = useStoredState<string | null>('lastBackupAt', null, (v) =>
    typeof v === 'string' ? v : null,
  );

  const [notices, setNotices] = useState<Notice[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const clock = useClock();
  const ctx: ScheduleContext = useMemo(() => ({ settings, overrides, clock }), [settings, overrides, clock]);
  const days = useMemo(() => dateRange(clock.today, SCHEDULE_DAYS), [clock.today]);
  const slots = useMemo(() => getSlots(settings), [settings]);
  const editing = tasks.find((t) => t.id === editingId) ?? null;

  const pushNotice = useCallback((kind: Notice['kind'], text: string) => {
    const id = newId();
    setNotices((n) => [...n, { id, kind, text }]);
    if (kind === 'success') window.setTimeout(() => setNotices((n) => n.filter((x) => x.id !== id)), 4000);
  }, []);

  const slotLabel = (date: string, start: number, s: Settings) => {
    const slot = findSlot(s, start);
    return `${formatMDW(date)} ${formatHour(start)}-${slot ? formatHour(slot.end) : ''}`;
  };

  /** 置けなくなったブロックを移した結果を画面で知らせる */
  const reportRelocation = (r: RelocateResult, s: Settings) => {
    for (const m of r.moved) {
      pushNotice(
        'info',
        `「${m.taskName}」を ${slotLabel(m.from.date, m.from.slotStart, settings)} から ${m.to
          .map((t) => slotLabel(t.date, t.slotStart, s))
          .join('・')} に移しました。`,
      );
    }
    for (const f of r.failed) {
      pushNotice('warn', `「${f.taskName}」の ${f.missingHours} 時間分を、同じ日に移せる空き枠がありませんでした。`);
    }
    if (r.failed.length > 0) {
      setUnscheduled((u) => [...u.filter((x) => !r.failed.some((f) => f.taskId === x.taskId)), ...r.failed]);
    }
  };

  // ---- タスク ----
  const submitTask = (input: TaskInput) => {
    if (editing) {
      setTasks((ts) => ts.map((t) => (t.id === editing.id ? { ...t, ...input } : t)));
      setEditingId(null);
      pushNotice('success', `「${input.name}」を更新しました。`);
    } else {
      setTasks((ts) => [...ts, { ...input, id: newId(), done: false, createdAt: Date.now() }]);
      pushNotice('success', `「${input.name}」を追加しました。`);
    }
    setDirty(true);
  };

  const deleteTask = (id: string) => {
    const t = tasks.find((x) => x.id === id);
    if (!t || !window.confirm(`「${t.name}」を削除しますか？`)) return;
    setTasks((ts) => ts.filter((x) => x.id !== id));
    setPlacements((ps) => ps.filter((p) => p.taskId !== id));
    setUnscheduled((u) => u.filter((x) => x.taskId !== id));
    if (editingId === id) setEditingId(null);
  };

  const toggleDone = (id: string) => {
    setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
    setDirty(true);
  };

  // ---- スケジュール ----
  const rebuild = () => {
    const r = buildSchedule(tasks, placements, ctx);
    setPlacements(r.placements);
    setUnscheduled(r.unscheduled);
    setDirty(false);
    if (r.reserveUsed.length > 0) {
      pushNotice(
        'info',
        `締め切りに間に合わせるため、次の日は空き枠を残せませんでした：${r.reserveUsed
          .map((x) => `${formatMDW(x.date)}（${x.taskName}）`)
          .join('、')}`,
      );
    }
    pushNotice(
      r.unscheduled.length > 0 ? 'warn' : 'success',
      r.unscheduled.length > 0
        ? 'スケジュールを作り直しましたが、入りきらないタスクがあります。'
        : 'スケジュールを作り直しました。',
    );
  };

  const toggleWorkDay = (date: string) => {
    const nextOverrides = { ...overrides, [date]: !isWorkDay(date, settings, overrides) };
    const r = relocateInvalid(tasks, placements, { ...ctx, overrides: nextOverrides });
    setOverrides(nextOverrides);
    setPlacements(r.placements);
    reportRelocation(r, settings);
  };

  const movePlacementTo = (placementId: string, date: string, slotStart: number) => {
    const r = movePlacement(placements, placementId, date, slotStart, ctx);
    if (r.ok) setPlacements(r.placements);
    else pushNotice('warn', r.reason);
  };

  const togglePin = (placementId: string) =>
    setPlacements((ps) => ps.map((p) => (p.id === placementId ? { ...p, pinned: !p.pinned } : p)));

  // ---- 設定 ----
  const saveSettings = (next: Settings) => {
    const r = relocateInvalid(tasks, placements, { ...ctx, settings: next });
    setSettings(next);
    setPlacements(r.placements);
    reportRelocation(r, next);
    setDirty(true);
    setShowSettings(false);
    pushNotice('success', '設定を保存しました。');
  };

  const clearOverrides = () => {
    const r = relocateInvalid(tasks, placements, { ...ctx, overrides: {} });
    setOverrides({});
    setPlacements(r.placements);
    reportRelocation(r, settings);
  };

  // ---- バックアップ ----
  const backupData: BackupData = { tasks, placements, settings, workOverrides: overrides };

  const importBackup = (data: BackupData) => {
    setTasks(data.tasks);
    setPlacements(data.placements);
    setSettings(data.settings);
    setOverrides(data.workOverrides);
    setUnscheduled([]);
    setEditingId(null);
    setDirty(true);
    pushNotice('success', 'バックアップから復元しました。');
  };

  const backupAge = daysSince(lastBackupAt);
  const needsBackup = tasks.length > 0 && (backupAge === null || backupAge >= 14);

  return (
    <div className="app">
      <header className="app-header">
        <h1>やること自動スケジューラー</h1>
        <div className="header-actions">
          <button type="button" className={`primary big${dirty ? ' attention' : ''}`} onClick={rebuild}>
            🔄 スケジュールを作り直す
          </button>
          <button type="button" onClick={() => setShowSettings((v) => !v)}>
            ⚙ 設定
          </button>
        </div>
      </header>

      {dirty && <p className="dirty-hint">タスクや設定が変わりました。「スケジュールを作り直す」を押すと反映されます。</p>}

      <NoticeList notices={notices} onDismiss={(id) => setNotices((n) => n.filter((x) => x.id !== id))} />

      {showSettings && (
        <>
          <SettingsPanel
            // 復元などで設定が外から変わったら、編集中の内容を作り直す
            key={JSON.stringify(settings)}
            settings={settings}
            overrideCount={Object.keys(overrides).length}
            onSave={saveSettings}
            onClearOverrides={clearOverrides}
            onClose={() => setShowSettings(false)}
          />
          <BackupPanel
            data={backupData}
            lastBackupAt={lastBackupAt}
            onExported={() => setLastBackupAt(new Date().toISOString())}
            onImport={importBackup}
          />
        </>
      )}

      <UnscheduledWarning items={unscheduled} tasks={tasks} />

      <div className="task-area">
        <TaskForm editing={editing} onSubmit={submitTask} onCancel={() => setEditingId(null)} />
        <TaskList
          tasks={tasks}
          today={clock.today}
          editingId={editingId}
          onEdit={(id) => {
            setEditingId(id);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onDelete={deleteTask}
          onToggleDone={toggleDone}
        />
      </div>

      <h2 className="section-title">2週間の予定</h2>
      <Calendar
        days={days}
        slots={slots}
        tasks={tasks}
        placements={placements}
        ctx={ctx}
        onToggleWorkDay={toggleWorkDay}
        onMove={movePlacementTo}
        onTogglePin={togglePin}
      />

      <footer className="app-footer">
        {needsBackup && (
          <p className="backup-reminder">
            {backupAge === null ? 'まだバックアップしていません。' : `最後のバックアップから${backupAge}日たちました。`}{' '}
            <button
              type="button"
              className="link"
              onClick={() => {
                setShowSettings(true);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            >
              バックアップする
            </button>
          </p>
        )}
        <p>データはこの端末のブラウザの中だけに保存されます。／バージョン {APP_VERSION}</p>
      </footer>
    </div>
  );
}
