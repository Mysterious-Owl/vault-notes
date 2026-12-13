// Vault Notes — offline app shell: registers / removes the service worker (public path /sw.js,
// generated at build time with the list of the app's files). Only devices with "Offline access"
// on get it; everywhere else the app is always loaded fresh from the network.

const SW_URL = '/sw.js';
let ttPolicy;

/** Trusted Types: the CSP only lets this exact URL be registered as a service worker. */
function swUrl() {
  if (window.trustedTypes?.createPolicy) {
    ttPolicy ||= window.trustedTypes.createPolicy('vn-sw', {
      createScriptURL: (u) => {
        if (u !== SW_URL) throw new TypeError('Blocked unexpected service worker URL');
        return u;
      },
    });
    return ttPolicy.createScriptURL(SW_URL);
  }
  return SW_URL;
}

const supported = () => 'serviceWorker' in navigator && import.meta.env.PROD;

/** Install (or update) the offline service worker. Resolves once its files are cached. */
export async function registerOffline() {
  if (!supported()) return false;
  const reg = await navigator.serviceWorker.register(swUrl(), { scope: '/', type: 'classic', updateViaCache: 'none' });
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

/** Remove the service worker and every file it cached. */
export async function unregisterOffline() {
  if (!('serviceWorker' in navigator)) return;
  for (const reg of await navigator.serviceWorker.getRegistrations()) await reg.unregister();
  if (window.caches) for (const k of await caches.keys()) if (k.startsWith('vn-app-')) await caches.delete(k);
}
