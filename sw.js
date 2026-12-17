/* Service worker: funciona sin conexión y revisa pagos en segundo plano cuando el navegador lo permite. */
'use strict';
importScripts('nucleo.js');

const CACHE = 'mis-pagos-v1';
const ARCHIVOS = [
  './',
  'index.html',
  'estilos.css',
  'app.js',
  'nucleo.js',
  'manifest.json',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// Responde desde caché y actualiza en segundo plano (solo archivos propios; no hay otros orígenes).
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const enCache = (await cache.match(req, { ignoreSearch: true }))
      || (req.mode === 'navigate' ? await cache.match('index.html') : undefined);
    const red = fetch(req)
      .then((r) => { if (r.ok) cache.put(req, r.clone()); return r; })
      .catch(() => null);
    if (enCache) { e.waitUntil(red); return enCache; }
    return (await red) || new Response('Sin conexión', { status: 503 });
  })());
});

// Chrome/Edge con la app instalada: el navegador despierta al SW periódicamente.
self.addEventListener('periodicsync', (e) => {
  if (e.tag === 'revisar-pagos') e.waitUntil(revisarYNotificar(self.registration));
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.tipo === 'revisar') e.waitUntil(revisarYNotificar(self.registration));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const v of ventanas) if ('focus' in v) return v.focus();
    return self.clients.openWindow((e.notification.data && e.notification.data.url) || './');
  })());
});
