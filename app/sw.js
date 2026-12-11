// Service worker mínimo: solo permite instalar la app. No guarda nada en caché
// (todo se pide a la red), para que nunca quede una versión vieja.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request));
});
