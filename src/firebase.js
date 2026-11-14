import { initializeApp } from 'firebase/app';
import { initializeAuth, browserSessionPersistence, indexedDBLocalPersistence, setPersistence } from 'firebase/auth';
import { initializeFirestore, memoryLocalCache } from 'firebase/firestore';

let services;
const REMEMBER_KEY = 'vn-remember-device';

/** Devices with fingerprint unlock enabled stay signed in; all others use session-only sign-in. */
function rememberedDevice() {
  try { return localStorage.getItem(REMEMBER_KEY) === '1'; } catch { return false; }
}

export function getServices() {
  if (services) return services;
  const env = import.meta.env;
  const config = {
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    appId: env.VITE_FIREBASE_APP_ID,
  };
  const missing = Object.entries(config).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) {
    throw new Error(`Firebase is not configured. Copy .env.example to .env.local and fill in: ${missing.join(', ')}. Then rebuild.`);
  }

  const app = initializeApp(config);

  // Default: session persistence — closing the tab signs you out.
  // No popupRedirectResolver → the SDK never loads iframes or third-party scripts.
  const auth = initializeAuth(app, {
    persistence: rememberedDevice() ? indexedDBLocalPersistence : browserSessionPersistence,
  });

  // Memory-only cache: nothing (not even ciphertext) is persisted in IndexedDB.
  const db = initializeFirestore(app, { localCache: memoryLocalCache() });

  services = { app, auth, db };
  return services;
}

/** Keep this device signed in (used with fingerprint unlock) or go back to session-only. */
export async function setRememberDevice(on) {
  const { auth } = getServices();
  await setPersistence(auth, on ? indexedDBLocalPersistence : browserSessionPersistence);
  try {
    if (on) localStorage.setItem(REMEMBER_KEY, '1');
    else localStorage.removeItem(REMEMBER_KEY);
  } catch { /* ignore */ }
}
