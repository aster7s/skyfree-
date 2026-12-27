// Skyfree service worker. Caches the app shell and local assets for offline use.
// It never caches API provider responses, Wikipedia, currency rates or the
// Nio Mind model download (the model keeps its own cache in OPFS).

const VERSION = 'skyfree-v16';
const SHELL = [
  './',
  './index.html',
  './app.css',
  './app.js',
  './manifest.webmanifest',
  './src/core/actions.js',
  './src/core/engine.js',
  './src/core/guards.js',
  './src/core/localai.js',
  './src/core/planner.js',
  './src/core/protocol.js',
  './src/core/router.js',
  './src/core/state.js',
  './src/core/store.js',
  './src/core/toolkit.js',
  './src/core/bridge.js',
  './src/core/taskRunner.js',
  './src/core/vault.js',
  './vendor/qrcode/qrcode.js',
  './vendor/wllama/wllama.js',
  './fonts/marcellus-400.woff2',
  './fonts/inter-300.woff2',
  './fonts/inter-400.woff2',
  './fonts/inter-500.woff2',
  './fonts/ibm-plex-mono-400.woff2',
  './fonts/ibm-plex-mono-500.woff2',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
];

const OPTIONAL = ['./vendor/wllama/wllama.wasm'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then(async (cache) => {
        await cache.addAll(SHELL);
        // The 10 MB engine is optional: do not fail the install if it is missing.
        await Promise.all(OPTIONAL.map((u) => cache.add(u).catch(() => {})));
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const NETWORK_FIRST = /\.(html|js|css)$/i;
const CACHE_FIRST = /\.(woff2?|png|jpg|jpeg|svg|ico|webmanifest|wasm)$/i;

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Only same-origin static files. Provider calls, model downloads, etc. pass through.
  if (url.origin !== self.location.origin) return;
  // Range requests (model resume in some browsers) pass through.
  if (req.headers.get('range')) return;

  // Navigations and app shell (JS/CSS/HTML) are network-first so a fresh deploy
  // is picked up on the first normal load. Fall back to cache when offline.
  const isShell = req.mode === 'navigate' || NETWORK_FIRST.test(url.pathname);
  if (isShell) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((cache) => cache.put(req, copy)).catch(() => {});
            if (req.mode === 'navigate') {
              caches.open(VERSION).then((cache) => cache.put('./index.html', copy.clone())).catch(() => {});
            }
          }
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : undefined)))
    );
    return;
  }

  // Fonts, images and wasm are cache-first (they are versioned by filename).
  if (CACHE_FIRST.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then((hit) => {
        if (hit) return hit;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        }).catch(() => undefined);
      })
    );
    return;
  }

  // Everything else: network-first with cache fallback.
  event.respondWith(
    fetch(req).then((res) => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(VERSION).then((cache) => cache.put(req, copy)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req))
  );
});

// Best-effort background timer wake-up (Chrome Android periodic sync).
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'skyfree-timers') {
    event.waitUntil(Promise.resolve());
  }
});

self.addEventListener('message', (event) => {
  if (event && event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});
