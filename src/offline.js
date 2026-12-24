// Vault Notes — offline app shell: registers / removes the service worker (public path /sw.js,
// generated at build time with the list of the app's files). Only devices with "Offline access"
// on get it; everywhere else the app is always loaded fresh from the network. Also registers the
// separate share receiver.

const SW_URL = '/sw.js';
const SHARE_SW_URL = '/share-sw.js'; // receives text shared from other apps; caches nothing
let ttPolicy;

/** Trusted Types: the CSP only lets these exact URLs be registered as service workers. */
function swUrl(url) {
  if (window.trustedTypes?.createPolicy) {
    ttPolicy ||= window.trustedTypes.createPolicy('vn-sw', {
      createScriptURL: (u) => {
        if (u !== SW_URL && u !== SHARE_SW_URL) throw new TypeError('Blocked unexpected service worker URL');
        return u;
      },
    });
    return ttPolicy.createScriptURL(url);
  }
  return url;
}

const supported = () => 'serviceWorker' in navigator && import.meta.env.PROD;

/** Install (or update) the offline service worker. Resolves once its files are cached. */
export async function registerOffline() {
  if (!supported()) return false;
  const reg = await navigator.serviceWorker.register(swUrl(SW_URL), { scope: '/', type: 'classic', updateViaCache: 'none' });
  const sw = reg.installing || reg.waiting || reg.active;
  if (sw && sw.state !== 'activated') {
    await new Promise((resolve) => {
      const done = () => { if (sw.state === 'activated' || sw.state === 'redundant') resolve(); };
      sw.addEventListener('statechange', done);
      done();
    });
  }
  return true;
}

/**
 * Install the share receiver (public/share-sw.js). It's on every device: without it, text shared
 * to the app would be sent to the web server instead of being caught on the device.
 */
export async function registerShare() {
  if (!supported()) return;
  await navigator.serviceWorker.register(swUrl(SHARE_SW_URL), { scope: '/share', type: 'classic', updateViaCache: 'none' });
}

/** Remove the offline service worker and every file it cached (the share receiver stays). */
export async function unregisterOffline() {
  if (!('serviceWorker' in navigator)) return;
  for (const reg of await navigator.serviceWorker.getRegistrations()) {
    if (new URL(reg.scope).pathname === '/') await reg.unregister();
  }
  if (window.caches) for (const k of await caches.keys()) if (k.startsWith('vn-app-')) await caches.delete(k);
}
