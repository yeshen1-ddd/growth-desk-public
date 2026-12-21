/**
 * 成长台 Service Worker
 * - 安装阶段预缓存全部运行时文件（绕过 HTTP 缓存拉取最新内容）；旧版运行中时停在 waiting，由页面提示条或下次重开平滑切换
 * - 激活阶段清理历史版本缓存并接管页面客户端
 * - 页面与代码命中本版本直接响应；浏览器后台检查 SW，安装新版本时整套更新
 * - 只接管本应用静态资源；不缓存 API 或其他应用的内容
 * - 所有路径均为相对路径，支持部署在任意静态子路径下
 */
// @precache-version-start
const CACHE_VERSION = 'growth-desk-07e30b9fb0';
// @precache-version-end

// @precache-assets-start
const PRECACHE_ASSETS = [
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './index.html',
  './manifest.webmanifest',
  './src/app.js',
  './src/core/ai-bridge.js',
  './src/core/ai-client.js',
  './src/core/backup.js',
  './src/core/body-stats.js',
  './src/core/career-due.js',
  './src/core/cloud-backup.js',
  './src/core/cloud-crypto.js',
  './src/core/cloud-request.js',
  './src/core/compatible-provider.js',
  './src/core/date.js',
  './src/core/db.js',
  './src/core/gym-backup.js',
  './src/core/gym-schedule.js',
  './src/core/gym-warm.js',
  './src/core/gym.js',
  './src/core/ids.js',
  './src/core/plan-pack.js',
  './src/core/plan-storage.js',
  './src/core/quick-actions.js',
  './src/core/schema.js',
  './src/core/weekly-entry.js',
  './src/modules/body/health-guide.txt',
  './src/modules/body/health-logic.js',
  './src/modules/body/health-markdown.js',
  './src/modules/body/health-quick-logic.js',
  './src/modules/body/health-quick.js',
  './src/modules/body/health-ui.js',
  './src/modules/body/index.js',
  './src/modules/body/logic.js',
  './src/modules/body/measurement-data.js',
  './src/modules/body/measurements.js',
  './src/modules/body/plan-adherence.js',
  './src/modules/career/actions.js',
  './src/modules/career/ai-prompts.js',
  './src/modules/career/draft.js',
  './src/modules/career/index.js',
  './src/modules/career/logic.js',
  './src/modules/career/views.js',
  './src/modules/diet/ai-prompts.js',
  './src/modules/diet/controls.js',
  './src/modules/diet/eaten-editor.js',
  './src/modules/diet/eaten-logic.js',
  './src/modules/diet/eaten-store.js',
  './src/modules/diet/eaten.js',
  './src/modules/diet/entry.js',
  './src/modules/diet/index.js',
  './src/modules/diet/library.js',
  './src/modules/diet/logic.js',
  './src/modules/diet/photo-picker.js',
  './src/modules/diet/portion-editor.js',
  './src/modules/diet/portions.js',
  './src/modules/diet/presets.js',
  './src/modules/diet/say.js',
  './src/modules/diet/variants.js',
  './src/modules/diet/vision.js',
  './src/modules/growth/ai-prompts.js',
  './src/modules/growth/index.js',
  './src/modules/growth/logic.js',
  './src/modules/growth/reviews.js',
  './src/modules/growth/side-posts.js',
  './src/modules/growth/weekly.js',
  './src/modules/registry.js',
  './src/modules/settings/index.js',
  './src/modules/settings/plan-import.js',
  './src/modules/settings/server.js',
  './src/modules/today/bento.js',
  './src/modules/today/index.js',
  './src/modules/today/plan-card.js',
  './src/modules/today/training-sheet.js',
  './src/router.js',
  './src/ui/backup-receipt.js',
  './src/ui/charts.js',
  './src/ui/components.js',
  './src/ui/motion.js',
  './src/ui/onboarding.js',
  './src/ui/styles.css',
];
// @precache-assets-end

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) =>
        cache.addAll(
          PRECACHE_ASSETS.map((assetUrl) => new Request(assetUrl, { cache: 'reload' }))
        )
      )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('growth-desk-') && key !== CACHE_VERSION)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

const reminderTitles={supplement:'补剂提醒',training:'训练提醒',follow:'求职跟进提醒',weekly:'每周回顾提醒'};
self.addEventListener('push', event=>{
  let kind;try{kind=event.data?.json()?.kind}catch{/* 格式异常也显示通用通知 */}
  event.waitUntil(self.registration.showNotification(reminderTitles[kind]||'成长台提醒',{body:'打开成长台查看。',tag:'growth-'+(kind||'reminder'),icon:'/icons/icon-192.png'}));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const opened=windows.find(w=>new URL(w.url).pathname==='/');
    return opened?opened.focus():self.clients.openWindow('/');
  })());
});

const assetURLs = new Set(PRECACHE_ASSETS.map(path => new URL(path, self.registration.scope).href));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return; // 云端导航与读写全部绕过缓存。
  if (url.origin !== self.location.origin || url.pathname === '/gym' || url.pathname.startsWith('/gym/')) return;

  // gen-precache 改变版本号；后台 install 更新整套文件，不逐个混用新旧模块。
  const key = request.mode === 'navigate' ? new URL('./index.html', self.registration.scope).href : url.href;
  if (!assetURLs.has(key)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION);
    const hit = await cache.match(key);
    if (hit) return hit;
    const response = await fetch(key, {cache: 'no-cache'});
    if (response.ok && !response.redirected) {
      const copy = response.clone();
      event.waitUntil(cache.put(key, copy).catch(() => {}));
    }
    return response;
  })());
});
