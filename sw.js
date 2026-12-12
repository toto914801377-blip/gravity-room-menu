/* ==========================================================================
   GRAVITY ROOM · 质引力 — PWA 离线缓存服务（Cache-First 策略）
   首次扫码打开即预缓存全部核心页面与 15 张高清 WebP 菜单原图，
   保证在地下室、弱网或完全断网环境下依然 60fps 丝滑秒开。
   ========================================================================== */

const CACHE_NAME = 'gravity-room-menu-v1.2.0';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './images/table-bg.webp',
  './images/drinks/01-cover.webp',
  './images/drinks/02-coffee-mocktail.webp',
  './images/drinks/03-rare-classics.webp',
  './images/drinks/04-curiosity.webp',
  './images/drinks/05-decade.webp',
  './images/drinks/06-seasonal.webp',
  './images/drinks/07-craft-beer.webp',
  './images/drinks/08-natural-wine-1.webp',
  './images/drinks/09-natural-wine-2.webp',
  './images/drinks/10-whisky.webp',
  './images/food/01-cover.webp',
  './images/food/02-left.webp',
  './images/food/03-center.webp',
  './images/food/04-right.webp',
  './images/food/05-guide.webp',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const isCodeAsset =
    request.mode === 'navigate' ||
    url.pathname.endsWith('.html') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('/');

  // Cache-First：优先直接命中本地离线缓存，零网络延迟（断网/地下室 60fps 秒开）
  // 核心页面代码采用后台静默更新（Stale-While-Revalidate），后续换季更新菜单可自动平滑升级
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cachedResponse) => {
      const networkFetch = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return networkResponse;
        })
        .catch(() => null);

      if (cachedResponse) {
        if (isCodeAsset) {
          event.waitUntil(networkFetch);
        }
        return cachedResponse;
      }

      return networkFetch.then((res) => {
        if (res) return res;
        if (request.mode === 'navigate') {
          return caches.match('./index.html');
        }
        return new Response('', { status: 503, statusText: 'Offline' });
      });
    })
  );
});
