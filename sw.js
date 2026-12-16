'use strict';
// Subí el número en cada publicación
const CACHE = 'zumb-shell-v1';
const SHELL = ['./', 'index.html', 'offline.html', 'css/style.css', 'js/app.js', 'js/pwa.js',
  'manifest.json', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('zumb-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Red primero para no servir versiones viejas; caché si no hay señal.
// Supabase y YouTube (otros dominios) no se tocan.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request);
      if (response.ok) event.waitUntil(cache.put(request, response.clone()));
      return response;
    } catch (_) {
      return (await cache.match(request, { ignoreSearch: true })) ||
        (request.mode === 'navigate' ? cache.match('offline.html') : Response.error());
    }
  })());
});
