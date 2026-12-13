import { initializeApp } from 'firebase/app';
import { initializeAuth, browserSessionPersistence, indexedDBLocalPersistence, setPersistence } from 'firebase/auth';
import {
  clearIndexedDbPersistence, initializeFirestore, memoryLocalCache, persistentLocalCache,
  persistentMultipleTabManager, terminate, waitForPendingWrites,
} from 'firebase/firestore';

let services;
const REMEMBER_KEY = 'vn-remember-device'; // fingerprint unlock is set up on this device
const OFFLINE_KEY = 'vn-offline';          // "Offline access" is on for this device

const flag = (k) => { try { return localStorage.getItem(k) === '1'; } catch { return false; } };
const setFlag = (k, on) => {
  try {
    if (on) localStorage.setItem(k, '1');
    else localStorage.removeItem(k);
  } catch { /* ignore */ }
};

export const offlineEnabled = () => flag(OFFLINE_KEY);
/** True when this run stores notes on the device (offline access was on when the app started). */
export let offlineCacheActive = false;
/** Stay signed in across restarts: needed by fingerprint unlock and by offline access. */
const keepSignedIn = () => flag(REMEMBER_KEY) || offlineEnabled();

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
    persistence: keepSignedIn() ? indexedDBLocalPersistence : browserSessionPersistence,
  });

  // Default: memory-only cache — nothing (not even ciphertext) is stored on the device.
  // With "Offline access" on, Firestore keeps the (encrypted) documents in IndexedDB so the
  // vault opens and unlocks without a connection; offline edits are queued and synced later.
  offlineCacheActive = offlineEnabled();
  const db = initializeFirestore(app, {
    localCache: offlineCacheActive
      ? persistentLocalCache({ tabManager: persistentMultipleTabManager() })
      : memoryLocalCache(),
  });

  services = { app, auth, db };
  return services;
}

/** Keep this device signed in (used with fingerprint unlock) or go back to session-only. */
export async function setRememberDevice(on) {
  const { auth } = getServices();
  setFlag(REMEMBER_KEY, on);
  await setPersistence(auth, keepSignedIn() ? indexedDBLocalPersistence : browserSessionPersistence);
}

/**
 * Turn offline access on/off for this device. On: stay signed in (the Firestore cache
 * switches to IndexedDB at the next start). Off: also wipes the on-device Firestore cache;
 * the caller reloads the page afterwards.
 */
export async function setOffline(on, { wipe = !on } = {}) {
  const { auth, db } = getServices();
  setFlag(OFFLINE_KEY, on);
  await setPersistence(auth, keepSignedIn() ? indexedDBLocalPersistence : browserSessionPersistence);
  if (wipe) {
    // let edits made offline reach the server before the local copy is wiped
    await Promise.race([waitForPendingWrites(db), new Promise((r) => setTimeout(r, 10_000))]);
    await terminate(db);
    await clearIndexedDbPersistence(db).catch((e) => console.warn('Could not clear the offline cache:', e));
  }
}
