// 集中タイマーを動かす係（時間を見張って、終わったら音を鳴らし、記録を残す）

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  advance,
  IDLE,
  normalizeTimer,
  pause,
  remainingMs,
  resume,
  startFocus,
  stop,
  type FocusSettings,
  type Session,
  type TimerEvent,
  type TimerState,
} from './focus';
import { newId } from './scheduler';
import { playChime, unlockAudio, vibrate } from './sound';
import { useStoredState } from './storage';

export interface FocusTimer {
  timer: TimerState;
  remaining: number;
  /** 終わったときのお知らせ（画面に大きく出す） */
  alert: TimerEvent[] | null;
  dismissAlert: () => void;
  start: (task: { id: string | null; name: string }) => void;
  pauseTimer: () => void;
  resumeTimer: () => void;
  /** 途中で終える。記録できたらその記録を返す */
  stopTimer: () => Session | null;
}

export function useFocusTimer(fs: FocusSettings, onRecord: (s: Session) => void): FocusTimer {
  const [timer, setTimer] = useStoredState<TimerState>('timer', IDLE, normalizeTimer);
  const [now, setNow] = useState(() => Date.now());
  const [alert, setAlert] = useState<TimerEvent[] | null>(null);

  // タイマーの合図の中から最新の値を見るため
  const timerRef = useRef(timer);
  timerRef.current = timer;
  const fsRef = useRef(fs);
  fsRef.current = fs;
  const onRecordRef = useRef(onRecord);
  onRecordRef.current = onRecord;

  /** 時間を確かめて、終わったフェーズがあれば進める */
  const check = useCallback(() => {
    const t = Date.now();
    setNow(t);
    const r = advance(timerRef.current, fsRef.current, t, newId);
    if (r.events.length === 0) return;
    timerRef.current = r.state;
    setTimer(r.state);
    for (const ev of r.events) {
      if (ev.type === 'focusDone' && ev.session) onRecordRef.current(ev.session);
    }
    setAlert(r.events);
    const last = r.events[r.events.length - 1];
    if (fsRef.current.sound) playChime(last.type === 'focusDone' ? 'focus' : 'break');
    vibrate();
  }, [setTimer]);

  // 動いている間は0.5秒ごとに確かめる。アプリに戻ってきたときもすぐ確かめる
  useEffect(() => {
    check();
    if (timer.phase === 'idle') return;
    const id = window.setInterval(check, 500);
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [timer.phase, check]);

  // タイマー中は画面が自動で消えないようにする（対応している端末のみ）
  useEffect(() => {
    if (timer.phase === 'idle' || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const l = await navigator.wakeLock.request('screen');
        if (cancelled) void l.release();
        else lock = l;
      } catch {
        // 省電力モードなどで使えないときは何もしない
      }
    };
    void acquire();
    const onVisible = () => void acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, [timer.phase]);

  const start = (task: { id: string | null; name: string }) => {
    unlockAudio();
    setAlert(null);
    setTimer(startFocus(task, fs, Date.now()));
  };

  const pauseTimer = () => setTimer(pause(timer, Date.now()));
  const resumeTimer = () => setTimer(resume(timer, Date.now()));

  const stopTimer = () => {
    const r = stop(timer, Date.now(), newId);
    setTimer(r.state);
    if (r.session) onRecord(r.session);
    return r.session;
  };

  return {
    timer,
    remaining: remainingMs(timer, now),
    alert,
    dismissAlert: () => setAlert(null),
    start,
    pauseTimer,
    resumeTimer,
    stopTimer,
  };
}
