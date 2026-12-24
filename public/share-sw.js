// Vault Notes — receives text (and pictures) shared from other apps (the manifest's share_target).
//
// This worker exists so shared text never leaves the device: it answers the POST to /share itself,
// keeps the text in memory only (no cache, no storage), and hands it to the app once. Its scope is
// /share, so it never sees any other request. It's separate from the offline worker (/sw.js).

const KEEP_MS = 60_000;
let pending = null;
let release = null;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('fetch', (event) => {
  if (new URL(event.request.url).pathname !== '/share') return;
  if (event.request.method !== 'POST') { event.respondWith(Response.redirect('/', 303)); return; }
  event.respondWith((async () => {
    const form = await event.request.formData();
    pending = Object.fromEntries(['title', 'text', 'url'].map((k) => [k, String(form.get(k) ?? '')]));
    const image = form.get('image');
    if (image instanceof File && image.size && image.type.startsWith('image/')) pending.image = image;
    return Response.redirect('/?shared', 303);
  })());
  // stay alive (so the text stays in memory) until the app has taken it
  event.waitUntil(new Promise((resolve) => {
    release = resolve;
    setTimeout(resolve, KEEP_MS);
  }).then(() => { pending = null; }));
});

self.addEventListener('message', (event) => {
  if (event.data !== 'take-share') return;
  event.ports[0]?.postMessage(pending);
  pending = null;
  release?.();
});
