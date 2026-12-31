// ---------------------------------------------------------------
// Service Worker ای‌ونت مستر
// - فایل‌های برنامه (assets) کش می‌شوند تا برنامه سریع و حتی آفلاین باز شود
// - صفحه اصلی: اول شبکه، در صورت قطعی نسخه ذخیره‌شده
// - چند API خواندنی (وظایف من، اعلان‌ها، مهمانان): اول شبکه، در صورت قطعی آخرین پاسخ
// - هیچ درخواست تغییری (POST) کش نمی‌شود؛ صف کارهای آفلاین در lib/offline.js است
// - اعلان گوشی (push) نمایش داده می‌شود و با لمس، برنامه باز می‌شود
// ---------------------------------------------------------------
const VERSION = 'evm-v7';
const SHELL = `${VERSION}-shell`;
const API = `${VERSION}-api`;
const OFFLINE_ACTIONS = ['me', 'get_branding', 'get_my_tasks', 'get_notifications', 'get_guests'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['./', 'index.html', 'manifest.webmanifest', 'theme-init.js', 'icons/icon-192.png'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('message', (e) => {
  if (e.data === 'clear-api-cache') caches.delete(API); // پس از خروج کاربر، داده‌های او از کش پاک می‌شود
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch (err) { /* اعلان بدون متن */ }
  e.waitUntil(self.registration.showNotification(d.t || 'اعلان جدید', { body: d.b || '', icon: 'icons/icon-192.png', badge: 'icons/favicon.png', dir: 'rtl', lang: 'fa', data: { url: d.u || '#/' } }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '#/', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
    // صفحه عمومی کارفرما یا مهمان که در همین مرورگر باز است دست نمی‌خورد
    const c = list.find((w) => w.url.startsWith(self.registration.scope) && !/#\/(portal|invite)\//.test(w.url));
    if (!c) return self.clients.openWindow(url);
    await c.focus();
    return c.navigate(url).catch(() => null);
  }));
});

const networkFirst = async (req, cacheName) => {
  try {
    const res = await fetch(req);
    if (res.ok) (await caches.open(cacheName)).put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await caches.match(req);
    if (hit) return hit;
    throw err;
  }
};

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  if (url.pathname.endsWith('/api.php')) {
    if (OFFLINE_ACTIONS.includes(url.searchParams.get('action'))) e.respondWith(networkFirst(req, API));
    return; // سایر درخواست‌های API فقط از شبکه
  }
  if (req.mode === 'navigate') {
    e.respondWith(networkFirst(req, SHELL).catch(() => caches.match('index.html')));
    return;
  }
  if (url.pathname.includes('/assets/') || url.pathname.includes('/icons/')) {
    // فایل‌های نسخه‌دار: اول کش
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      // پاسخ خطا (مثلاً ۴۰۴ هنگام آپلود نسخه جدید) ذخیره نمی‌شود؛ وگرنه برنامه تا پاک شدن کش خراب می‌ماند
      if (res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(req, copy)); }
      return res;
    })));
  }
});
