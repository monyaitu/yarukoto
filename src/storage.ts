// ブラウザの localStorage への保存（リロードしても、アプリを更新しても消えない）

import { useEffect, useState } from 'react';
import { toDateStr } from './dateUtils';
import type { Clock } from './scheduler';

/** 保存場所の名前。これを変えると今までのデータが読めなくなるので変えないこと */
const PREFIX = 'task-scheduler:v1:';

function load<T>(key: string, initial: T, normalize?: (v: unknown) => T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) return initial;
    const parsed: unknown = JSON.parse(raw);
    return normalize ? normalize(parsed) : (parsed as T);
  } catch {
    return initial;
  }
}

/** useState と同じ使い方で、値を localStorage に自動保存する */
export function useStoredState<T>(key: string, initial: T, normalize?: (v: unknown) => T) {
  const [value, setValue] = useState<T>(() => load(key, initial, normalize));
  useEffect(() => {
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch {
      // 容量不足などで保存できなくても画面は動かす
    }
  }, [key, value]);
  return [value, setValue] as const;
}

/** ブラウザに「このサイトのデータは勝手に消さないで」とお願いする（対応ブラウザのみ） */
export function requestPersistentStorage(): void {
  try {
    void navigator.storage?.persist?.().catch(() => undefined);
  } catch {
    // 非対応なら何もしない
  }
}

function getClock(): Clock {
  const now = new Date();
  return { today: toDateStr(now), hour: now.getHours() + now.getMinutes() / 60 };
}

/** 今日の日付と今の時刻（1分ごと、およびアプリに戻ってきたときに更新） */
export function useClock(): Clock {
  const [clock, setClock] = useState<Clock>(getClock);
  useEffect(() => {
    const update = () => setClock(getClock());
    const id = window.setInterval(update, 60_000);
    const onVisible = () => document.visibilityState === 'visible' && update();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return clock;
}
