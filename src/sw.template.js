// Vault Notes — offline service worker. Built into /sw.js by vite.config.js (which fills in the
// file list and version). Registered only on devices with "Offline access" on.
//
// It caches the app's own files only. Note data never passes through here: Firestore keeps the
// (encrypted) notes in IndexedDB, and requests to Google's APIs are not intercepted.

const VERSION = '__VN_VERSION__';
const FILES = JSON.parse('__VN_FILES__'); // '/', hashed /assets/*, /worker/*, icons, manifest
const CACHE = `vn-app-${VERSION}`;
const NAV_TIMEOUT = 4000; // ms to wait for a fresh page before using the cached one

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key.startsWith('vn-app-') && key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Firebase APIs go straight to the network
  if (req.mode === 'navigate') event.respondWith(page(req));
  else event.respondWith(file(req, url));
});

/** The page: network first (always the latest app when online), cached copy when offline. */
async function page(req) {
  const cache = await caches.open(CACHE);
  const fresh = fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') cache.put('/', res.clone());
    return res;
  });
  const timeout = new Promise((resolve) => setTimeout(resolve, NAV_TIMEOUT, null));
  try {
    const res = await Promise.race([fresh, timeout]);
    if (res) return res;
  } catch { /* offline: fall through */ }
  const cached = await cache.match('/');
  return cached || fresh; // nothing cached yet: keep waiting for the network
}

/** Hashed files never change: serve from the cache, fetch (and keep) anything missing. */
async function file(req, url) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.type === 'basic' && /^\/(assets|worker|icons)\//.test(url.pathname)) cache.put(req, res.clone());
  return res;
}
