import { useCallback, useEffect, useMemo, useState } from 'react';
import Calendar from './components/Calendar';
import RecurringEvents from './components/RecurringEvents';
import { NoticeList, UnscheduledWarning, type Notice } from './components/Notices';
import SettingsPanel from './components/SettingsPanel';
import TaskForm, { type TaskInput } from './components/TaskForm';
import TaskList from './components/TaskList';
import FocusAlert from './components/FocusAlert';
import FocusTimerPanel from './components/FocusTimerPanel';
import Records from './components/Records';
import {
  DEFAULT_FOCUS,
  formatClock,
  formatDuration,
  normalizeFocusSettings,
  normalizeSessions,
  type FocusSettings,
  type Session,
} from './focus';
import { useFocusTimer } from './useFocusTimer';
import { dateRange, formatHour, formatMDW } from './dateUtils';
import {
  buildSchedule,
  movePlacement,
  newId,
  relocateInvalid,
  SCHEDULE_DAYS,
  type RelocateResult,
  type ScheduleContext,
  type Thinned,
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
import { DEFAULT_SETTINGS, type Placement, type RecurringEvent, type Settings, type Task, type WorkOverrides } from './types';
import { APP_VERSION } from './version';
import { everyDaysLabel } from './components/TaskList';
import UpdateBanner from './components/UpdateBanner';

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
  const [thinned, setThinned] = useStoredState<Thinned[]>('thinned', [], (v) =>
    Array.isArray(v) ? (v as Thinned[]).filter((x) => typeof x?.taskId === 'string' && typeof x?.everyDays === 'number') : [],
  );
  const [dirty, setDirty] = useStoredState<boolean>('dirty', false, (v) => v === true);
  const [lastBackupAt, setLastBackupAt] = useStoredState<string | null>('lastBackupAt', null, (v) =>
    typeof v === 'string' ? v : null,
  );

  const [sessions, setSessions] = useStoredState<Session[]>('sessions', [], normalizeSessions);
  const [focusSettings, setFocusSettings] = useStoredState<FocusSettings>(
    'focusSettings',
    DEFAULT_FOCUS,
    normalizeFocusSettings,
  );

  const [notices, setNotices] = useState<Notice[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const addSession = useCallback((s: Session) => setSessions((list) => [...list, s]), [setSessions]);
  const focus = useFocusTimer(focusSettings, addSession);
  // タイマーが動いていたら、開いたときにタイマーの画面を出す
  const [tab, setTab] = useState<'plan' | 'timer' | 'records'>(() => (focus.timer.phase !== 'idle' ? 'timer' : 'plan'));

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

  // 開いたとき、今の設定では置けない枠（新しく入った昼休みなど）にあるブロックを同じ日の空き枠へ移す
  useEffect(() => {
    const r = relocateInvalid(tasks, placements, ctx);
    if (r.moved.length === 0 && r.failed.length === 0) return;
    setPlacements(r.placements);
    pushNotice('info', '昼休みなど、使えなくなった枠にあった予定を同じ日の空き枠へ移しました。');
    if (r.failed.length > 0) {
      setUnscheduled((u) => [...u.filter((x) => !r.failed.some((f) => f.taskId === x.taskId)), ...r.failed]);
    }
    // 開いたときに1回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    setThinned((th) => th.filter((x) => x.taskId !== id));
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
    setThinned(r.thinned);
    setDirty(false);
    if (r.thinned.length > 0) {
      pushNotice(
        'info',
        `空き枠が足りないため、重要度が低いタスクの回数を減らしました：${r.thinned
          .map((x) => `「${x.taskName}」${everyDaysLabel(x.everyDays)}`)
          .join('、')}`,
      );
    }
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

  const changeRecurring = (recurring: RecurringEvent[]) => {
    const next = { ...settings, recurring };
    const r = relocateInvalid(tasks, placements, { ...ctx, settings: next });
    setSettings(next);
    setPlacements(r.placements);
    reportRelocation(r, next);
    setDirty(true);
    pushNotice('success', '定期の予定を保存しました。');
  };

  const clearOverrides = () => {
    const r = relocateInvalid(tasks, placements, { ...ctx, overrides: {} });
    setOverrides({});
    setPlacements(r.placements);
    reportRelocation(r, settings);
  };

  // ---- バックアップ ----
  const backupData: BackupData = {
    tasks,
    placements,
    settings,
    workOverrides: overrides,
    sessions,
    focusSettings,
  };

  const importBackup = (data: BackupData) => {
    setTasks(data.tasks);
    setPlacements(data.placements);
    setSettings(data.settings);
    setOverrides(data.workOverrides);
    setSessions(data.sessions);
    setFocusSettings(data.focusSettings);
    setUnscheduled([]);
    setThinned([]);
    setEditingId(null);
    setDirty(true);
    pushNotice('success', 'バックアップから復元しました。');
  };

  // ---- 集中タイマー ----
  const stopFocus = () => {
    const wasFocus = focus.timer.phase === 'focus';
    const session = focus.stopTimer();
    if (session) pushNotice('success', `「${session.taskName}」${formatDuration(session.seconds)}を記録しました。`);
    else if (wasFocus) pushNotice('info', '1分未満だったので記録しませんでした。');
    return session;
  };

  const backupAge = daysSince(lastBackupAt);
  const needsBackup = tasks.length > 0 && (backupAge === null || backupAge >= 14);

  return (
    <div className="app">
      <UpdateBanner />
      <header className="app-header">
        <div className="header-top">
          <h1>やること自動スケジューラー</h1>
          <button type="button" onClick={() => setShowSettings((v) => !v)}>
            ⚙ 設定
          </button>
        </div>
        <nav className="tabs" aria-label="画面の切り替え">
          <button type="button" className={tab === 'plan' ? 'active' : ''} onClick={() => setTab('plan')}>
            📅 予定
          </button>
          <button type="button" className={tab === 'timer' ? 'active' : ''} onClick={() => setTab('timer')}>
            ⏱ タイマー
            {focus.timer.phase !== 'idle' && (
              <span className={`tab-clock phase-${focus.timer.phase}`}>{formatClock(focus.remaining)}</span>
            )}
          </button>
          <button type="button" className={tab === 'records' ? 'active' : ''} onClick={() => setTab('records')}>
            📊 記録
          </button>
        </nav>
      </header>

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

      {tab === 'plan' && (
        <>
          <div className="plan-actions">
            <button type="button" className={`primary big${dirty ? ' attention' : ''}`} onClick={rebuild}>
              🔄 スケジュールを作り直す
            </button>
          </div>
          {dirty && (
            <p className="dirty-hint">タスクや設定が変わりました。「スケジュールを作り直す」を押すと反映されます。</p>
          )}
          <UnscheduledWarning items={unscheduled} tasks={tasks} />

          <div className="task-area">
            <TaskForm editing={editing} onSubmit={submitTask} onCancel={() => setEditingId(null)} />
            <TaskList
              tasks={tasks}
              thinned={thinned}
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

          <RecurringEvents events={settings.recurring} today={clock.today} onChange={changeRecurring} />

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
        </>
      )}

      {tab === 'timer' && (
        <FocusTimerPanel
          focus={{ ...focus, stopTimer: stopFocus }}
          fs={focusSettings}
          onChangeFs={setFocusSettings}
          tasks={tasks}
          placements={placements}
          sessions={sessions}
          today={clock.today}
        />
      )}

      {tab === 'records' && (
        <Records
          sessions={sessions}
          tasks={tasks}
          today={clock.today}
          onAdd={(x) => {
            addSession(x);
            pushNotice('success', `「${x.taskName}」${formatDuration(x.seconds)}を記録しました。`);
          }}
          onDelete={(id) => setSessions((list) => list.filter((x) => x.id !== id))}
        />
      )}

      {focus.alert && (
        <FocusAlert
          events={focus.alert}
          onFocusAgain={() => {
            focus.start({ id: focus.timer.taskId, name: focus.timer.taskName });
            setTab('timer');
          }}
          onClose={focus.dismissAlert}
        />
      )}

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
