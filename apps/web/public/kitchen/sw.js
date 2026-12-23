/* Global Amaravati Kitchen PWA Service Worker (scoped to /kitchen/)
 * Security policy: NEVER cache API responses, orders, phone numbers, payments, or invoices.
 * Only caches safe static assets (icons, manifest, Next.js static chunks).
 */
const SW_VERSION = 'ga-kitchen-v2.0.0';
const STATIC_CACHE = `${SW_VERSION}-static`;
const PRECACHE_URLS = [
  '/kitchen/manifest.webmanifest',
  '/icons/kitchen-192.png',
  '/icons/kitchen-512.png',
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
            .filter((k) => k.startsWith('ga-kitchen-') && k !== STATIC_CACHE)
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

  // Only cache static assets (icons, manifest, CSS/JS chunks)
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

// Web Push Notifications (Kitchen)
self.addEventListener('push', (event) => {
  if (!event.data) return;
  let data = {};
  try {
    data = event.data.json();
  } catch {
    data = { title: 'Global Amaravati Kitchen', body: event.data.text() };
  }
  const title = data.title || 'Global Amaravati Kitchen';
  const options = {
    body: data.body || 'New approved kitchen ticket.',
    icon: '/icons/kitchen-192.png',
    badge: '/icons/kitchen-192.png',
    tag: data.tag || 'ga-kitchen-alert',
    renotify: true,
    requireInteraction: true,
    data: { url: data.url || '/kitchen', eventType: data.eventType || 'kitchen_alert' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/kitchen';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes('/kitchen') && 'focus' in client) {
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
