/* Global Amaravati Waiter PWA Service Worker (scoped to /waiter/)
 * Security policy: NEVER cache API responses, orders, phone numbers, payments, or invoices.
 * Only caches safe static assets (icons, manifest, Next.js static chunks).
 */
const SW_VERSION = 'ga-waiter-v2.0.0';
const STATIC_CACHE = `${SW_VERSION}-static`;
const PRECACHE_URLS = [
  '/waiter/manifest.webmanifest',
  '/icons/waiter-192.png',
  '/icons/waiter-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => cache.addAll(PRECACHE_URLS)).catch(() => {}),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('ga-waiter-') && k !== STATIC_CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // NEVER cache API, Socket.IO, or dynamic HTML pages containing operational state
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/socket.io/') ||
    req.mode === 'navigate'
  ) {
    return;
  }

  const isSafeStatic =
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.endsWith('.webmanifest');

  if (!isSafeStatic) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const clone = res.clone();
          caches.open(STATIC_CACHE).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      });
    }),
  );
});

// Web Push Notifications (Waiter)
self.addEventListener('push', (event) => {
  if (!event.data) return;
  let data = {};
  try {
    data = event.data.json();
  } catch {
    data = { title: 'Global Amaravati Waiter', body: event.data.text() };
  }
  const title = data.title || 'Global Amaravati Waiter';
  const options = {
    body: data.body || 'New floor notification.',
    icon: '/icons/waiter-192.png',
    badge: '/icons/waiter-192.png',
    tag: data.tag || 'ga-waiter-alert',
    renotify: true,
    requireInteraction: data.eventType === 'service_request',
    data: { url: data.url || '/waiter', eventType: data.eventType || 'waiter_alert' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/waiter';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes('/waiter') && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
