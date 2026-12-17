import { useEffect, useState } from 'react';
import { APP_VERSION } from '../version';

/** 公開中の版がこの画面の版より新しければ、「更新する」ボタンを出す */
export default function UpdateBanner() {
  const [latest, setLatest] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    if (!import.meta.env.PROD) return;
    const check = async () => {
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}version.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data: unknown = await res.json();
        const v = (data as { version?: unknown }).version;
        if (typeof v === 'string' && v !== APP_VERSION) setLatest(v);
      } catch {
        // オフラインなら何もしない
      }
    };
    void check();
    const onVisible = () => document.visibilityState === 'visible' && void check();
    document.addEventListener('visibilitychange', onVisible);
    const id = window.setInterval(check, 30 * 60_000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(id);
    };
  }, []);

  if (!latest) return null;

  const update = async () => {
    setUpdating(true);
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      await reg?.update();
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    } catch {
      // 失敗しても読み込み直しはする
    }
    window.location.reload();
  };

  return (
    <div className="update-banner" role="status">
      <span>新しいバージョン（{latest}）があります</span>
      <button type="button" className="primary" onClick={update} disabled={updating}>
        {updating ? '更新中…' : '更新する'}
      </button>
    </div>
  );
}
