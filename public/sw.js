// TenZora service worker (speed pass, testing branch).
// - Hashed /assets/* : cache-first (immutable filenames, _headers already
//   sends 1y immutable; SW copy makes hard-refresh/repeat instant offline).
// - /api/home-sections GET : stale-while-revalidate — last-good section JSON
//   renders immediately, network refresh replaces it for the next load.
// - Navigations (SPA shell): network-first, cached shell fallback so a
//   slow/offline reload shows the app instead of a bare "Offline" page.
// - Other same-origin static (image/font): stale-while-revalidate.
// - Everything else (auth, watchlist, other APIs, cross-origin): network.
const VERSION = 'v2';
const ASSET_CACHE = `tz-assets-${VERSION}`;
const API_CACHE = `tz-api-${VERSION}`;
const SHELL_CACHE = `tz-shell-${VERSION}`;
const STATIC_CACHE = `tz-static-${VERSION}`;
const KNOWN_CACHES = [ASSET_CACHE, API_CACHE, SHELL_CACHE, STATIC_CACHE];
const SHELL_KEY = '/__tz_shell__';

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Versioned purge: drop every cache from older SW versions.
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => !KNOWN_CACHES.includes(k)).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

async function staleWhileRevalidate(event, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(event.request);
  const network = fetch(event.request).then(res => {
    if (res.ok) cache.put(event.request, res.clone());
    return res;
  });
  if (cached) {
    event.waitUntil(network.catch(() => {}));
    return cached;
  }
  return network;
}

async function networkFirstShell(event) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const res = await fetch(event.request);
    // Cache a copy of the SPA shell for offline/slow fallback. Only HTML
    // responses; SEO/server pages are also HTML and render fine offline
    // as their last-seen copy via the request-keyed entry below.
    if (res.ok && (res.headers.get('content-type') || '').includes('text/html')) {
      cache.put(event.request, res.clone());
      cache.put(SHELL_KEY, res.clone());
    }
    return res;
  } catch (error) {
    const exact = await cache.match(event.request);
    if (exact) return exact;
    const shell = await cache.match(SHELL_KEY);
    if (shell) return shell;
    throw error;
  }
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // cross-origin: network

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request, ASSET_CACHE));
    return;
  }
  if (url.pathname === '/api/home-sections' || url.pathname === '/api/cached' || url.pathname === '/api/watch-order') {
    event.respondWith(staleWhileRevalidate(event, API_CACHE));
    return;
  }
  if (request.mode === 'navigate') {
    event.respondWith(networkFirstShell(event));
    return;
  }
  if (['image', 'font', 'style', 'script'].includes(request.destination)
      && !url.pathname.startsWith('/api/')) {
    event.respondWith(staleWhileRevalidate(event, STATIC_CACHE));
  }
  // All other same-origin GETs (auth/account/other APIs): network only.
});
