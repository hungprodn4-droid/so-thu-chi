const CACHE_NAME = 'so-thu-chi-shell-__BUILD_ID__';
const SHELL_ASSETS = ['/', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          SHELL_ASSETS.map((assetUrl) =>
            fetch(new Request(assetUrl, { cache: 'reload' })).then((resp) => {
              if (resp.ok) return cache.put(assetUrl, resp);
            })
          )
        )
      )
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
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
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname === '/sw.js' ||
    url.pathname === '/version.json'
  ) {
    return;
  }

  // HTML navigation requests: always bypass browser HTTP cache so new JS bundle hashes load immediately
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.html')) {
    event.respondWith(
      fetch(new Request(req.url, { cache: 'no-store' }))
        .then((networkResp) => {
          if (networkResp && networkResp.status === 200) {
            const cloned = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/', cloned));
          }
          return networkResp;
        })
        .catch(() => caches.match('/').then((cached) => cached || caches.match(req)))
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then((networkResp) => {
        if (networkResp && networkResp.status === 200 && url.origin === self.location.origin) {
          const cloned = networkResp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, cloned));
        }
        return networkResp;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match('/')))
  );
});
