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
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    url.pathname === '/sw.js' ||
    url.pathname === '/version.json'
  ) {
    return;
  }

  // Hashed Vite assets (/assets/*): Cache-First for instant <30ms mobile startup!
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((networkResp) => {
          if (networkResp && networkResp.status === 200) {
            const cloned = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, cloned));
          }
          return networkResp;
        });
      })
    );
    return;
  }

  // App shell HTML (/) — Stale-While-Revalidate for instant launch (pwaAutoUpdate checks /api/health in background!)
  if (req.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.html')) {
    // Bypass cache only when explicitly force-reloading via ?_v=...
    if (url.searchParams.has('_v')) {
      event.respondWith(
        fetch(new Request(req.url, { cache: 'no-store' })).then((networkResp) => {
          if (networkResp && networkResp.status === 200) {
            const cloned = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/', cloned));
          }
          return networkResp;
        })
      );
      return;
    }

    event.respondWith(
      caches.match('/').then((cached) => {
        const networkFetch = fetch(new Request('/', { cache: 'no-store' }))
          .then((networkResp) => {
            if (networkResp && networkResp.status === 200) {
              const cloned = networkResp.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put('/', cloned));
            }
            return networkResp;
          })
          .catch(() => cached);

        return cached || networkFetch;
      })
    );
    return;
  }

  // Other static files (icons, manifest): Stale-While-Revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((networkResp) => {
          if (networkResp && networkResp.status === 200) {
            const cloned = networkResp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, cloned));
          }
          return networkResp;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
