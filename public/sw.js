// オフラインでも開けるようにするための仕組み（Service Worker）
// - ネットにつながっていれば、いつも最新版を取りに行く（更新がすぐ反映される）
// - つながっていなければ、前に保存しておいた版を表示する

const CACHE = 'task-scheduler-cache-v2';
const INDEX_URL = new URL('./', self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        // トップページと、そこから読み込むファイルを先に保存しておく
        const res = await fetch(INDEX_URL, { cache: 'no-cache' });
        if (res.ok) {
          const html = await res.clone().text();
          await cache.put(INDEX_URL, res);
          const urls = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
            .map((m) => new URL(m[1], INDEX_URL))
            .filter((u) => u.origin === self.location.origin)
            .map((u) => u.href);
          await Promise.all(urls.map((u) => cache.add(u).catch(() => undefined)));
        }
      } catch {
        // オフラインでインストールされた場合は何もしない
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (new URL(req.url).origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        // ページ本体と version.json は、ブラウザの一時保存を使わず毎回取りに行く
        const fresh = req.mode === 'navigate' || req.url.endsWith('/version.json');
        const res = fresh ? await fetch(req.url, { cache: 'no-store' }) : await fetch(req);
        if (res.ok) await cache.put(req, res.clone());
        return res;
      } catch {
        const cached = await cache.match(req, { ignoreSearch: true });
        if (cached) return cached;
        if (req.mode === 'navigate') {
          const index = await cache.match(INDEX_URL);
          if (index) return index;
        }
        return Response.error();
      }
    })(),
  );
});
