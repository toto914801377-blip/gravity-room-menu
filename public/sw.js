/* ==========================================================================
   GRAVITY ROOM · 质引力 — 智能版本化 PWA 离线缓存服务
   策略：
   1. menu-config.json：Network-First（有网优先检查最新版本，3.5 秒弱网超时或断网立即读取本地缓存）
   2. 菜单图片（/images/*）：按 menu-config.json 的 version 独立建仓缓存；
      检测到 version 变化时，自动静默拉取新图并清理全部旧版本图片缓存，杜绝老客人看到旧价格。
   3. 核心页面（HTML/CSS/JS）：Stale-While-Revalidate（离线 0ms 秒开 + 有网后台静默升级）
   ========================================================================== */

const SHELL_CACHE = 'gravity-shell-v2.2.0';
const CONFIG_CACHE = 'gravity-config-v2.0.0';
const IMAGE_CACHE_PREFIX = 'gravity-menu-images-';

const SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json',
  './apple-touch-icon.png',
  './favicon.ico',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

function buildVersionedImageUrls(config) {
  const version = encodeURIComponent(config?.version || '1');
  const rawPaths = [];
  if (config?.tableBackground) rawPaths.push(config.tableBackground);
  (config?.drinks?.pages || []).forEach((p) => {
    if (p?.image) rawPaths.push(p.image);
  });
  if (config?.food?.cover?.image) rawPaths.push(config.food.cover.image);
  (config?.food?.panels || []).forEach((p) => {
    if (p?.image) rawPaths.push(p.image);
  });
  if (config?.food?.guide?.image) rawPaths.push(config.food.guide.image);

  const unique = Array.from(new Set(rawPaths));
  return unique.map((p) => `./${String(p).replace(/^\.?\//, '')}?v=${version}`);
}

async function syncImagesForConfig(config) {
  if (!config || !config.version) return;
  const targetCacheName = `${IMAGE_CACHE_PREFIX}${config.version}`;
  const urls = buildVersionedImageUrls(config);
  const cache = await caches.open(targetCacheName);

  // 逐张静默预缓存新版本图片（已存在则跳过）
  await Promise.all(
    urls.map(async (url) => {
      try {
        const hit = await cache.match(url);
        if (hit) return;
        const res = await fetch(url, { cache: 'no-cache' });
        if (res && res.status === 200) {
          await cache.put(url, res);
        }
      } catch {
        // 单张拉取失败不中断其余缓存
      }
    })
  );

  // 自动清理所有旧版本号的图片缓存，彻底释放旧价格旧图
  const allKeys = await caches.keys();
  await Promise.all(
    allKeys
      .filter((key) => key.startsWith(IMAGE_CACHE_PREFIX) && key !== targetCacheName)
      .map((oldKey) => caches.delete(oldKey))
  );

  // 通知所有已打开的页面：新版本菜单已就绪
  const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  clientsList.forEach((client) => {
    client.postMessage({ type: 'MENU_UPDATED', version: config.version });
  });
}

async function fetchWithTimeout(request, timeoutMs = 3500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { cache: 'no-store', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/* --------------------------------------------------------------------------
   Install：预缓存核心页面框架 + 当前 menu-config.json 及全套菜单图片
   -------------------------------------------------------------------------- */
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const shellCache = await caches.open(SHELL_CACHE);
      await shellCache.addAll(SHELL_ASSETS);

      try {
        const configRes = await fetch('./menu-config.json', { cache: 'no-store' });
        if (configRes && configRes.ok) {
          const configCache = await caches.open(CONFIG_CACHE);
          await configCache.put('./menu-config.json', configRes.clone());
          const configData = await configRes.json();
          await syncImagesForConfig(configData);
        }
      } catch {
        // 首次安装时若网络异常，留待后续访问时自动同步
      }

      await self.skipWaiting();
    })()
  );
});

/* --------------------------------------------------------------------------
   Activate：清理历史遗留缓存（兼容从 v1.x 平滑升级）
   -------------------------------------------------------------------------- */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter(
            (key) =>
              key !== SHELL_CACHE &&
              key !== CONFIG_CACHE &&
              !key.startsWith(IMAGE_CACHE_PREFIX)
          )
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

/* --------------------------------------------------------------------------
   Fetch：分类型精准路由缓存策略
   -------------------------------------------------------------------------- */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 管理后台（/admin）与接口（/api/*）永不离线缓存，确保实时直连服务端
  if (url.pathname.startsWith('/admin') || url.pathname.startsWith('/api/')) return;

  // 1. menu-config.json -> Network-First（有网优先检查更新，弱网超时/断网立即读缓存）
  if (url.pathname.endsWith('/menu-config.json')) {
    event.respondWith(
      (async () => {
        const configCache = await caches.open(CONFIG_CACHE);
        const prevCached = await configCache.match('./menu-config.json');
        let prevVersion = null;
        if (prevCached) {
          try {
            prevVersion = (await prevCached.clone().json())?.version || null;
          } catch {
            prevVersion = null;
          }
        }

        try {
          const networkRes = await fetchWithTimeout('./menu-config.json', 3500);
          if (networkRes && networkRes.ok) {
            await configCache.put('./menu-config.json', networkRes.clone());
            const freshConfig = await networkRes.clone().json();
            const newVersion = freshConfig?.version;

            // 若版本号变动，或当前版本图片仓尚不存在，立即后台静默更新图片并清理旧缓存
            if (newVersion) {
              const targetCacheName = `${IMAGE_CACHE_PREFIX}${newVersion}`;
              const hasTarget = await caches.has(targetCacheName);
              if (newVersion !== prevVersion || !hasTarget) {
                event.waitUntil(syncImagesForConfig(freshConfig));
              }
            }
            return networkRes;
          }
        } catch {
          // 离线或信号极差超时 -> 直接使用本地缓存配置
        }

        if (prevCached) return prevCached;
        return new Response('{}', {
          status: 503,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      })()
    );
    return;
  }

  // 2. 菜单图片（/images/*）-> 精确版本号 Cache-First + 按需拉取入仓
  if (url.pathname.includes('/images/')) {
    event.respondWith(
      (async () => {
        // 严格匹配含 ?v=版本号 的精确 URL，确保换版后绝不命中旧图
        const exactHit = await caches.match(request);
        if (exactHit) return exactHit;

        try {
          const networkRes = await fetch(request);
          if (networkRes && networkRes.status === 200) {
            const ver = url.searchParams.get('v') || 'latest';
            const imgCache = await caches.open(`${IMAGE_CACHE_PREFIX}${ver}`);
            imgCache.put(request, networkRes.clone());
            return networkRes;
          }
        } catch {
          // 极端断网兜底：退回匹配同路径任意已缓存版本
          const fallbackHit = await caches.match(request, { ignoreSearch: true });
          if (fallbackHit) return fallbackHit;
        }

        return new Response('', { status: 503, statusText: 'Offline' });
      })()
    );
    return;
  }

  // 3. 页面核心框架（HTML / CSS / JS / 图标）-> Stale-While-Revalidate
  event.respondWith(
    (async () => {
      const shellCache = await caches.open(SHELL_CACHE);
      const cached = await shellCache.match(request, { ignoreSearch: true });

      const networkPromise = fetch(request)
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            shellCache.put(request, res.clone());
          }
          return res;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkPromise);
        return cached;
      }

      const fresh = await networkPromise;
      if (fresh) return fresh;

      if (request.mode === 'navigate') {
        const indexFallback = await shellCache.match('./index.html');
        if (indexFallback) return indexFallback;
      }
      return new Response('', { status: 503, statusText: 'Offline' });
    })()
  );
});
