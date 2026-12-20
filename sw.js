// Service Worker – שומר את קבצי האפליקציה כדי שתיפתח גם בלי אינטרנט.
// חשוב: בכל העלאה של גרסה חדשה יש להעלות את המספר כאן.
const VERSION = 'v1.1.0';
const CACHE = 'gan-visits-' + VERSION;

const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/util.js',
  './js/db.js',
  './js/store.js',
  './js/sync.js',
  './js/model.js',
  './js/filters.js',
  './js/xlsx.js',
  './js/export.js',
  './js/print.js',
  './js/backup.js',
  './js/views/gardens.js',
  './js/views/visit.js',
  './js/views/visits.js',
  './js/views/tasks.js',
  './js/views/settings.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith(new URL('api/', self.registration.scope).pathname)) return; // סנכרון – תמיד ישירות לשרת
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      if (req.mode === 'navigate') return (await cache.match('./index.html')) || Response.error();
      return Response.error();
    }
  })());
});
